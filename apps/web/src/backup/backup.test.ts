import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { deflateSync, unzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJob } from "../db/repositories/jobs";
import { saveProfile } from "../db/repositories/profile";
import { setFollowUpThresholds, setSetting } from "../db/repositories/settings";
import { enqueue } from "../db/repositories/tasks";
import {
  backlogItems,
  files,
  jobPostings,
  profile,
  refCategories,
  reminderDismissals,
  tasks,
} from "../db/schema";
import { seedLookups } from "../db/seed/seed";
import { createTestDb } from "../db/testing";
import { jobInputSchema, profileInputSchema } from "../db/validation";
import { deriveBackupKey, encryptPayload } from "./crypto";
import { BackupFormatError, BackupKeyError } from "./errors";
import { createBackup } from "./export";
import { BACKUP_FORMAT_VERSION, type Manifest } from "./manifest";
import { openBackup, readBackup } from "./read";
import { readSchemaVersion } from "./schema-version";
import { CURRENT_SCHEMA_VERSION, dropTablesNewerThan, rewriteBackup } from "./testing";

/** A ZIP written by hand: entries may share a block of data and state any size. */
function handMadeZip(
  blocks: { data: Uint8Array; method?: 0 | 8 }[],
  entries: { name: string; block: number; stated?: number }[],
) {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let at = 0;
  for (const { data, method = 0 } of blocks) {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(method, 8);
    offsets.push(at);
    parts.push(header, Buffer.from(data));
    at += header.length + data.length;
  }
  const directory = at;
  for (const { name, block, stated } of entries) {
    const { data, method = 0 } = blocks[block] as { data: Uint8Array; method?: 0 | 8 };
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(stated ?? data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offsets[block] as number, 42);
    parts.push(header, Buffer.from(name));
    at += header.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(at - directory, 12);
  end.writeUInt32LE(directory, 16);
  return Buffer.concat([...parts, end]);
}

/** Adds the ZIP64 records that let a directory claim far more entries than it holds. */
function claimingEntries(zip: Buffer, count: number) {
  const body = zip.subarray(0, zip.length - 22);
  const end = zip.subarray(zip.length - 22);
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeUInt32LE(count, 32);
  record.writeUInt32LE(end.readUInt32LE(16), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeUInt32LE(body.length, 8);
  return Buffer.concat([body, record, locator, end]);
}

const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);
const RESUME = Buffer.from("%PDF-1.4 resume bytes with a marker: RESUME-MARKER-77");

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
  await t.db.delete(tasks);
});
afterEach(() => t.cleanup());

const now = new Date("2026-11-29T10:00:00.000Z");
const backup = (key = KEY) =>
  createBackup({ db: t.db, key, appVersion: "0.1.0", schemaVersion: CURRENT_SCHEMA_VERSION, now });

/** A tracker with a bit of everything in it. */
async function fill() {
  const [file] = await t.db
    .insert(files)
    .values({
      kind: "resume",
      mime: "application/pdf",
      size: RESUME.length,
      sha256: "x".repeat(64),
      content: RESUME,
    })
    .returning({ id: files.id });
  await saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob: "1994-06-15", category: "cat:obc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 2, ctc: 987654 },
    }),
  );
  await t.db
    .update(profile)
    .set({
      resumeFileId: file?.id,
      embedding: Array.from({ length: 768 }, () => 0.5),
      embeddingModel: "nomic-embed",
    })
    .where(eq(profile.id, 1));
  const job = await createJob(
    t.db,
    jobInputSchema.parse({
      sector_type: "GOVERNMENT",
      organization: "Kerala PSC Unique Org",
      title: "Clerk",
      eligibility_criteria: { schema_version: 1, age: { max: 40, as_on: "2026-01-01" } },
    }),
  );
  await t.db
    .update(jobPostings)
    .set({ embedding: Array.from({ length: 768 }, () => 0.1), embeddingModel: "nomic-embed" });
  await t.db
    .insert(reminderDismissals)
    .values({ type: "deadline_24h", subject: job.jobId, triggerKey: "2026-03-15Tend" });
  await t.db
    .insert(refCategories)
    .values({ key: "custom:1", label: "My own category", kind: "reservation", isCustom: true });
  await t.db.insert(backlogItems).values([
    {
      sourceType: "CLIPPER",
      sourceUrl: "https://example.test/pending",
      contentHash: "h-pending",
      candidate: { organization: "Pending Org", title: "Analyst" },
    },
    {
      sourceType: "SCRAPER",
      sourceUrl: "https://example.test/rejected",
      contentHash: "h-rejected",
      status: "rejected",
      candidate: null,
    },
  ]);
  await setFollowUpThresholds(t.db, { applied_days: 9, assessment_days: 4, cold_days: 50 });
  await setSetting(t.db, "ai_api_key", "sk-SECRET-VALUE");
  await setSetting(t.db, "extension_pairing_token", "pair-SECRET");
  await setSetting(t.db, "passcode_hash", "hash-SECRET");
  await setSetting(t.db, "recovery_key_confirmed", { at: 1 });
  await enqueue(t.db, { type: "recompute_eligibility", payload: { report: false } });
  return { fileId: file?.id as string, job };
}

const contains = (bytes: Uint8Array, text: string) =>
  Buffer.from(bytes).includes(Buffer.from(text));

describe("createBackup and openBackup", () => {
  it("round-trips the tables and the uploaded files", async () => {
    const { fileId, job } = await fill();
    const { bytes, manifest } = await backup();
    const opened = openBackup(bytes, KEY);

    expect(opened.manifest).toEqual(manifest);
    expect(opened.tables.profile).toHaveLength(1);
    expect(opened.tables.job_postings).toHaveLength(1);
    expect(opened.tables.applications).toHaveLength(1);
    expect(opened.tables.stage_history).toHaveLength(1);
    expect(opened.tables.reminder_dismissals).toHaveLength(1);
    expect(opened.tables.backlog_items).toHaveLength(2);
    expect(opened.tables.backlog_items).toContainEqual(
      expect.objectContaining({ status: "rejected", candidate: null }),
    );
    expect(opened.tables.job_postings?.[0]).toMatchObject({
      id: job.jobId,
      organization: "Kerala PSC Unique Org",
    });
    expect(Buffer.from(opened.files.get(fileId) as Uint8Array)).toEqual(RESUME);
    expect(opened.tables.files?.[0]).toMatchObject({ id: fileId, mime: "application/pdf" });
    expect(opened.tables.files?.[0]).not.toHaveProperty("content");
  });

  it("records the counts, versions and time in the manifest", async () => {
    await fill();
    const { manifest } = await backup();
    expect(manifest).toMatchObject({
      format_version: BACKUP_FORMAT_VERSION,
      app_version: "0.1.0",
      schema_version: CURRENT_SCHEMA_VERSION,
      created_at: "2026-11-29T10:00:00.000Z",
      embedding_model: "nomic-embed",
      file_count: 1,
    });
    expect(manifest.row_counts).toMatchObject({
      profile: 1,
      job_postings: 1,
      files: 1,
      ref_categories: 1,
    });
  });

  it("leaves out embeddings, the task queue, seeded lookups and secrets", async () => {
    await fill();
    const opened = openBackup((await backup()).bytes, KEY);

    expect(opened.tables).not.toHaveProperty("tasks");
    for (const row of [opened.tables.profile?.[0], opened.tables.job_postings?.[0]]) {
      expect(row).not.toHaveProperty("embedding");
      expect(row).not.toHaveProperty("embeddingModel");
    }
    expect(opened.tables.ref_categories).toEqual([
      expect.objectContaining({ key: "custom:1", isCustom: true }),
    ]);
    expect(opened.tables.ref_regions).toEqual([]);

    const keys = (opened.tables.settings as { key: string }[]).map((row) => row.key);
    expect(keys).toEqual(["follow_up_thresholds"]);
  });

  it("keeps nothing readable in the file: no personal data and no secrets", async () => {
    await fill();
    const { bytes } = await backup();
    for (const text of [
      "Kerala PSC Unique Org",
      "1994-06-15",
      "987654",
      "RESUME-MARKER-77",
      "sk-SECRET-VALUE",
      "pair-SECRET",
      "hash-SECRET",
    ]) {
      expect(contains(bytes, text)).toBe(false);
    }
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual(["manifest.json", "payload.enc"]);
    const manifestText = new TextDecoder().decode(entries["manifest.json"]);
    for (const text of ["Kerala", "1994", "RESUME"]) expect(manifestText).not.toContain(text);
  });

  it("uses a fresh salt and nonce every time", async () => {
    await fill();
    const [a, b] = [await backup(), await backup()];
    expect(a.manifest.kdf_salt).not.toBe(b.manifest.kdf_salt);
    expect(a.manifest.iv).not.toBe(b.manifest.iv);
    expect(readBackup(a.bytes).ciphertext).not.toEqual(readBackup(b.bytes).ciphertext);
  });

  it("works for an empty tracker", async () => {
    const opened = openBackup((await backup()).bytes, KEY);
    expect(opened.manifest.file_count).toBe(0);
    expect(opened.tables.profile).toEqual([]);
  });

  it("refuses a recovery key that is not 64 hex characters", async () => {
    await expect(backup("short")).rejects.toThrow(RangeError);
    expect(() => openBackup(new Uint8Array(), "nothex")).toThrow();
  });
});

describe("a backup that cannot be trusted", () => {
  /** The same backup with one outer entry replaced. */
  function withEntry(bytes: Uint8Array, name: string, replace: (data: Uint8Array) => Uint8Array) {
    const entries = unzipSync(bytes);
    const changed: Record<string, [Uint8Array, { level: 0 }]> = {};
    for (const [entry, data] of Object.entries(entries)) {
      changed[entry] = [entry === name ? replace(data) : data, { level: 0 }];
    }
    return zipSync(changed);
  }

  it("fails with the wrong key", async () => {
    await fill();
    const { bytes } = await backup();
    expect(() => openBackup(bytes, OTHER_KEY)).toThrow(BackupKeyError);
  });

  it("fails when any manifest field is edited, even one that is still valid", async () => {
    await fill();
    const { bytes, manifest } = await backup();
    const edited = withEntry(bytes, "manifest.json", () =>
      new TextEncoder().encode(JSON.stringify({ ...manifest, schema_version: 2 })),
    );
    expect(() => openBackup(edited, KEY)).toThrow(BackupKeyError);
    const spaced = withEntry(bytes, "manifest.json", (data) =>
      new TextEncoder().encode(`${new TextDecoder().decode(data)} `),
    );
    expect(() => openBackup(spaced, KEY)).toThrow(BackupKeyError);
  });

  it("fails when the encrypted payload is changed or cut short", async () => {
    await fill();
    const { bytes } = await backup();
    const flipped = withEntry(bytes, "payload.enc", (data) => {
      const copy = Uint8Array.from(data);
      copy[Math.floor(copy.length / 2)] = (copy[Math.floor(copy.length / 2)] ?? 0) ^ 1;
      return copy;
    });
    expect(() => openBackup(flipped, KEY)).toThrow(BackupKeyError);
    const cut = withEntry(bytes, "payload.enc", (data) => data.subarray(0, data.length - 5));
    expect(() => openBackup(cut, KEY)).toThrow(BackupKeyError);
    const tiny = withEntry(bytes, "payload.enc", () => new Uint8Array(3));
    expect(() => openBackup(tiny, KEY)).toThrow(BackupKeyError);
  });

  it("fails when a payload is moved under another backup's manifest", async () => {
    await fill();
    const first = await backup();
    const second = await backup();
    const mixed = withEntry(first.bytes, "payload.enc", () => readBackup(second.bytes).ciphertext);
    expect(() => openBackup(mixed, KEY)).toThrow(BackupKeyError);
  });

  it("refuses a file that is not a backup", () => {
    expect(() => readBackup(new Uint8Array([1, 2, 3]))).toThrow(BackupFormatError);
    expect(() =>
      readBackup(zipSync({ "manifest.json": new Uint8Array([1]) }, { level: 0 })),
    ).toThrow(BackupFormatError);
    expect(() =>
      readBackup(
        zipSync(
          {
            "manifest.json": new Uint8Array(),
            "payload.enc": new Uint8Array(),
            "extra.txt": new Uint8Array(),
          },
          { level: 0 },
        ),
      ),
    ).toThrow(/unexpected entry/);
    expect(() =>
      readBackup(
        zipSync({ "../manifest.json": new Uint8Array(), "payload.enc": new Uint8Array() }),
      ),
    ).toThrow(BackupFormatError);
  });

  it("refuses a manifest that is unreadable, invalid, or from another format version", async () => {
    await fill();
    const { bytes, manifest } = await backup();
    const manifestOf = (data: Uint8Array) => withEntry(bytes, "manifest.json", () => data);
    expect(() => readBackup(manifestOf(new Uint8Array([0xff, 0xfe])))).toThrow(/not readable/);
    expect(() => readBackup(manifestOf(new TextEncoder().encode("[]")))).toThrow(/not valid/);
    expect(() =>
      readBackup(
        manifestOf(new TextEncoder().encode(JSON.stringify({ ...manifest, format_version: 2 }))),
      ),
    ).toThrow(/different version/);
    expect(() =>
      readBackup(manifestOf(new TextEncoder().encode(JSON.stringify({ ...manifest, extra: 1 })))),
    ).toThrow(/not valid/);
  });
});

describe("a correctly encrypted backup with a bad payload", () => {
  /** Encrypts an arbitrary inner archive under a valid manifest, as a hostile but key-holding writer could. */
  function forge(
    inner: Record<string, Uint8Array>,
    patch: Partial<Manifest> = {},
    rowCounts: Record<string, number> = {},
  ) {
    const payload = zipSync(
      Object.fromEntries(Object.entries(inner).map(([k, v]) => [k, [v, { level: 0 }]])),
    );
    return seal(payload, patch, rowCounts);
  }

  function seal(
    payload: Uint8Array,
    patch: Partial<Manifest> = {},
    rowCounts: Record<string, number> = {},
  ) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const manifest: Manifest = {
      format_version: 1,
      app_version: "0.1.0",
      schema_version: 3,
      created_at: now.toISOString(),
      embedding_model: null,
      row_counts: rowCounts,
      file_count: 0,
      kdf_salt: salt.toString("hex"),
      iv: iv.toString("hex"),
      payload_sha256: createHash("sha256").update(payload).digest("hex"),
      ...patch,
    };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    return zipSync({
      "manifest.json": [manifestBytes, { level: 0 }],
      "payload.enc": [
        encryptPayload(payload, deriveBackupKey(KEY, salt), iv, manifestBytes),
        { level: 0 },
      ],
    });
  }
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const tableNames = [
    "files",
    "profile",
    "job_postings",
    "job_posting_history",
    "applications",
    "stage_history",
    "settings",
    "reminder_dismissals",
    "ref_categories",
    "ref_regions",
    "ref_qualification_levels",
    "ref_disciplines",
  ];
  const emptyTables = () =>
    Object.fromEntries(tableNames.map((n) => [`tables/${n}.json`, json([])]));
  const zeroCounts = () => Object.fromEntries(tableNames.map((n) => [n, 0]));

  it("accepts a minimal valid payload", () => {
    const opened = openBackup(forge(emptyTables(), {}, zeroCounts()), KEY);
    expect(opened.files.size).toBe(0);
  });

  it("refuses entries with unexpected names, such as a path that climbs out", () => {
    for (const name of ["../evil", "tables/tasks.json", "files/not-an-id", "notes.txt"]) {
      expect(() =>
        openBackup(forge({ ...emptyTables(), [name]: json([]) }, {}, zeroCounts()), KEY),
      ).toThrow(/unexpected entry/);
    }
  });

  it("refuses a payload that does not match its manifest", () => {
    expect(() =>
      openBackup(forge(emptyTables(), { payload_sha256: "0".repeat(64) }, zeroCounts()), KEY),
    ).toThrow(/do not match/);
    expect(() =>
      openBackup(forge(emptyTables(), {}, { ...zeroCounts(), profile: 4 }), KEY),
    ).toThrow(/row count/);
    expect(() => openBackup(forge(emptyTables(), { file_count: 2 }, zeroCounts()), KEY)).toThrow(
      /file count/,
    );
  });

  it("refuses a missing table, and one that is not a list or not JSON", () => {
    const { "tables/profile.json": _omitted, ...missing } = emptyTables();
    expect(() => openBackup(forge(missing, {}, zeroCounts()), KEY)).toThrow(/no profile data/);
    expect(() =>
      openBackup(
        forge({ ...emptyTables(), "tables/profile.json": json({ a: 1 }) }, {}, zeroCounts()),
        KEY,
      ),
    ).toThrow(/not readable/);
    expect(() =>
      openBackup(
        forge(
          { ...emptyTables(), "tables/profile.json": new Uint8Array([0xff]) },
          {},
          zeroCounts(),
        ),
        KEY,
      ),
    ).toThrow(/not readable/);
  });

  /** The empty tables plus file entries, with the archive's directory written by hand. */
  const withFiles = (blocks: Uint8Array[], listed: { block: number; stated?: number }[]) => {
    const tables = Object.values(emptyTables()).map((data) => ({ data }));
    const names = Object.keys(emptyTables());
    return handMadeZip(
      [...tables.map((t) => t.data), ...blocks].map((data) => ({ data })),
      [
        ...names.map((name, block) => ({ name, block })),
        ...listed.map(({ block, stated }) => ({
          name: `files/${randomUUID()}`,
          block: names.length + block,
          stated,
        })),
      ],
    );
  };

  it("refuses entries that state less than they hold, which would slip past the size cap", () => {
    const block = new Uint8Array(100_000);
    const payload = withFiles(
      [block, block],
      [
        { block: 0, stated: 0 },
        { block: 1, stated: 0 },
      ],
    );
    expect(() =>
      openBackup(seal(payload, { file_count: 2 }, zeroCounts()), KEY, {
        maxUncompressedBytes: 50_000,
      }),
    ).toThrow(/misstates its size/);
  });

  it("refuses many entries that point at the same data", () => {
    const payload = withFiles([new Uint8Array(100_000)], [{ block: 0 }, { block: 0 }]);
    expect(() => openBackup(seal(payload, { file_count: 2 }, zeroCounts()), KEY)).toThrow(
      /share data/,
    );
  });

  it("refuses more files than the manifest declares, without unpacking them all", () => {
    const payload = withFiles([new Uint8Array(1), new Uint8Array(1)], [{ block: 0 }, { block: 1 }]);
    expect(() => openBackup(seal(payload, { file_count: 1 }, zeroCounts()), KEY)).toThrow(
      /more files than it declares/,
    );
  });

  it("refuses more data than a backup can hold (zip-bomb cap), before inflating it", () => {
    const big = forge(
      { ...emptyTables(), "tables/profile.json": new Uint8Array(4096).fill(32) },
      {},
      zeroCounts(),
    );
    expect(() => openBackup(big, KEY, { maxUncompressedBytes: 1024 })).toThrow(
      /too large|more data/,
    );
  });
});

describe("a file made to tie up the reader, before any key is asked for", () => {
  const timed = (bytes: Uint8Array, message: RegExp) => {
    const from = Date.now();
    expect(() => readBackup(bytes)).toThrow(message);
    expect(Date.now() - from).toBeLessThan(1500); // generous: each of these takes milliseconds
  };

  it("stops at a repeated entry, without reading what follows", () => {
    const entries = ["payload.enc", "payload.enc", "x"].map((name, block) => ({ name, block }));
    const blocks = entries.map(() => ({ data: new Uint8Array(1) }));
    timed(handMadeZip(blocks, entries), /repeats an entry/);
  });

  it("decompresses nothing: a compressed outer entry is refused unread", () => {
    const data = deflateSync(new Uint8Array(50_000_000));
    timed(
      handMadeZip([{ data, method: 8 }], [{ name: "payload.enc", block: 0, stated: 10 }]),
      /zipped again/,
    );
  });

  it("stops at the first bad entry of a directory that claims millions", () => {
    const zip = handMadeZip([{ data: new Uint8Array(1) }], [{ name: "x", block: 0 }]);
    timed(claimingEntries(zip, 8_000_000), /unexpected entry/);
  });
});

describe("readSchemaVersion", () => {
  it("counts the migrations this build ships", () => {
    const folder = fileURLToPath(new URL("../../drizzle", import.meta.url));
    expect(readSchemaVersion(folder)).toBeGreaterThanOrEqual(3);
  });
});

describe("a backup made before some tables existed", () => {
  const LOOKUPS = ["ref_categories", "ref_regions", "ref_qualification_levels", "ref_disciplines"];
  const olderThanLookups = (bytes: Uint8Array, keepLookups = false) =>
    rewriteBackup(bytes, KEY, ({ tables, manifest }) => {
      manifest.schema_version = 1; // the lookup tables came with migration 0001
      dropTablesNewerThan(tables, 2); // everything added after the lookup tables
      if (!keepLookups) for (const name of LOOKUPS) delete tables[name];
    });

  it("opens, with the missing tables read as empty", async () => {
    await fill();
    const opened = openBackup(olderThanLookups((await backup()).bytes), KEY);
    expect(opened.manifest.schema_version).toBe(1);
    for (const name of LOOKUPS) expect(opened.tables[name]).toEqual([]);
    expect(opened.tables.profile).toHaveLength(1);
  });

  it("is refused if it holds data for a table its version cannot have", async () => {
    await fill();
    const { bytes } = await backup();
    expect(() => openBackup(olderThanLookups(bytes, true), KEY)).toThrow(
      /data its version cannot have/,
    );
  });

  it("still needs every table that did exist", async () => {
    await fill();
    const broken = rewriteBackup((await backup()).bytes, KEY, ({ tables }) => {
      delete tables.profile;
    });
    expect(() => openBackup(broken, KEY)).toThrow(/no profile data/);
  });
});
