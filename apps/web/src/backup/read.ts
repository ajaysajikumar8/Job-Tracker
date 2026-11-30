import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { decryptPayload, deriveBackupKey } from "./crypto";
import { BackupFormatError } from "./errors";
import { type Manifest, parseManifest } from "./manifest";
import { EXPORTED } from "./registry";

/** Limits on what a backup may claim to contain, so a hostile file cannot exhaust memory. */
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_PAYLOAD_BYTES = 256 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;

const OUTER = new Set(["manifest.json", "payload.enc"]);
const TABLE_ENTRY = new Map(EXPORTED.map((spec) => [`tables/${spec.name}.json`, spec.name]));
const FILE_ENTRY = /^files\/[0-9a-f-]{36}$/;

/** Unzips only entries that pass `accept`, refusing any other name or any entry over `maxBytes`. */
function unzipChecked(
  data: Uint8Array,
  accept: (name: string) => boolean,
  maxBytes: (name: string) => number,
  total = Number.POSITIVE_INFINITY,
): Record<string, Uint8Array> {
  const seen: string[] = [];
  let problem: string | undefined;
  let size = 0;
  let out: Record<string, Uint8Array>;
  try {
    out = unzipSync(data, {
      filter(file) {
        seen.push(file.name);
        size += file.originalSize;
        if (!accept(file.name)) problem ??= `an unexpected entry (${file.name.slice(0, 80)})`;
        else if (file.originalSize > maxBytes(file.name)) problem ??= "an entry that is too large";
        else if (size > total) problem ??= "more data than a backup can hold";
        return problem === undefined;
      },
    });
  } catch {
    throw new BackupFormatError("The file is not a backup.");
  }
  if (problem) throw new BackupFormatError(`The backup contains ${problem}.`);
  if (new Set(seen).size !== seen.length)
    throw new BackupFormatError("The backup repeats an entry.");
  return out;
}

/** The plaintext half: manifest and encrypted payload. Needs no key, so a newer or foreign backup is refused early. */
export function readBackup(bytes: Uint8Array): {
  manifest: Manifest;
  manifestBytes: Uint8Array;
  ciphertext: Uint8Array;
} {
  const entries = unzipChecked(
    bytes,
    (name) => OUTER.has(name),
    (name) => (name === "manifest.json" ? MAX_MANIFEST_BYTES : MAX_PAYLOAD_BYTES),
  );
  const manifestBytes = entries["manifest.json"];
  const ciphertext = entries["payload.enc"];
  if (!manifestBytes || !ciphertext) throw new BackupFormatError("The file is not a backup.");
  return { manifest: parseManifest(manifestBytes), manifestBytes, ciphertext };
}

export type OpenedBackup = {
  manifest: Manifest;
  /** Rows by table name, exactly as exported. Not yet validated against the current schemas. */
  tables: Record<string, unknown[]>;
  /** Uploaded files by file id. */
  files: Map<string, Uint8Array>;
};

/**
 * Decrypts and unpacks a backup. Nothing is parsed until the GCM tag has verified, so a wrong key
 * or an edited manifest or payload fails here and gives nothing to read.
 */
export function openBackup(
  bytes: Uint8Array,
  recoveryKey: string,
  { maxUncompressedBytes = MAX_UNCOMPRESSED_BYTES } = {},
): OpenedBackup {
  const { manifest, manifestBytes, ciphertext } = readBackup(bytes);
  const payload = decryptPayload(
    ciphertext,
    deriveBackupKey(recoveryKey, Buffer.from(manifest.kdf_salt, "hex")),
    Buffer.from(manifest.iv, "hex"),
    manifestBytes,
  );
  if (createHash("sha256").update(payload).digest("hex") !== manifest.payload_sha256) {
    throw new BackupFormatError("The backup's contents do not match its manifest.");
  }

  const entries = unzipChecked(
    payload,
    (name) => TABLE_ENTRY.has(name) || FILE_ENTRY.test(name),
    () => maxUncompressedBytes,
    maxUncompressedBytes,
  );
  const tables: Record<string, unknown[]> = {};
  const files = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(entries)) {
    const table = TABLE_ENTRY.get(name);
    if (table) {
      try {
        const rows: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
        if (!Array.isArray(rows)) throw new Error("not a list");
        tables[table] = rows;
      } catch {
        throw new BackupFormatError(`The backup's ${table} data is not readable.`);
      }
    } else {
      files.set(name.slice("files/".length), data);
    }
  }

  for (const spec of EXPORTED) {
    if (spec.since > manifest.schema_version) {
      // The table did not exist yet when this backup was made.
      if (tables[spec.name] !== undefined) {
        throw new BackupFormatError(`The backup holds ${spec.name} data its version cannot have.`);
      }
      tables[spec.name] = [];
      continue;
    }
    if (tables[spec.name] === undefined) {
      throw new BackupFormatError(`The backup has no ${spec.name} data.`);
    }
    if (manifest.row_counts[spec.name] !== tables[spec.name]?.length) {
      throw new BackupFormatError(
        `The backup's ${spec.name} row count does not match its manifest.`,
      );
    }
  }
  if (manifest.file_count !== files.size) {
    throw new BackupFormatError("The backup's file count does not match its manifest.");
  }
  return { manifest, tables, files };
}
