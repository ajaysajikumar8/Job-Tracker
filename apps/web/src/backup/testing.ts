import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { deriveBackupKey, encryptPayload } from "./crypto";
import type { Manifest } from "./manifest";
import { openBackup } from "./read";
import { EXPORTED } from "./registry";
import { readSchemaVersion } from "./schema-version";

/** The schema version of this build, so a test never hardcodes one that the next migration makes stale. */
export const CURRENT_SCHEMA_VERSION = readSchemaVersion(
  fileURLToPath(new URL("../../drizzle", import.meta.url)),
);

/** Removes the tables that did not exist yet at `version`, as a backup made then would lack them. */
export function dropTablesNewerThan(tables: BackupDraft["tables"], version: number) {
  for (const spec of EXPORTED) if (spec.since > version) delete tables[spec.name];
}

export type BackupDraft = {
  tables: Record<string, Record<string, unknown>[]>;
  files: Map<string, Uint8Array>;
  manifest: Partial<Manifest>;
};

/**
 * Test support: opens a real backup, lets a test change what is inside, and seals it again under
 * the same key with a fresh manifest. Row and file counts follow the changes unless the test sets
 * them itself. This is how a test makes a backup an older release, or a hostile writer who holds the key, could produce.
 */
export function rewriteBackup(
  bytes: Uint8Array,
  key: string,
  mutate: (draft: BackupDraft) => void,
): Uint8Array {
  const opened = openBackup(bytes, key);
  const draft: BackupDraft = {
    tables: structuredClone(opened.tables) as BackupDraft["tables"],
    files: new Map(opened.files),
    manifest: {},
  };
  mutate(draft);

  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [name, rows] of Object.entries(draft.tables)) {
    entries[`tables/${name}.json`] = [new TextEncoder().encode(JSON.stringify(rows)), { level: 0 }];
  }
  for (const [id, content] of draft.files) entries[`files/${id}`] = [content, { level: 0 }];
  const payload = zipSync(entries);

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const manifest: Manifest = {
    ...opened.manifest,
    row_counts: Object.fromEntries(Object.entries(draft.tables).map(([n, r]) => [n, r.length])),
    file_count: draft.files.size,
    kdf_salt: salt.toString("hex"),
    iv: iv.toString("hex"),
    payload_sha256: createHash("sha256").update(payload).digest("hex"),
    ...draft.manifest,
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  return zipSync({
    "manifest.json": [manifestBytes, { level: 0 }],
    "payload.enc": [
      encryptPayload(payload, deriveBackupKey(key, salt), iv, manifestBytes),
      { level: 0 },
    ],
  });
}
