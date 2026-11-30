import { createHash, randomBytes } from "node:crypto";
import { zipSync } from "fflate";
import type { Executor } from "../db/repositories/executor";
import { deriveBackupKey, encryptPayload } from "./crypto";
import { BACKUP_FORMAT_VERSION, type Manifest } from "./manifest";
import { EXPORTED } from "./registry";

type Row = Record<string, unknown>;

export type BackupInput = {
  db: Executor;
  /** The recovery key (64 hex characters): it encrypts the payload (ADR 0009). */
  key: string;
  appVersion: string;
  /** The number of Drizzle migrations applied; see `readSchemaVersion`. */
  schemaVersion: number;
  now?: Date;
};

/**
 * Builds an encrypted backup (ADR 0008): a ZIP holding the plaintext `manifest.json` and the
 * encrypted `payload.enc`. Tables are read in one transaction, so the snapshot is consistent. The
 * payload is built in memory: single-user data plus 10 MB resumes stays in the tens of megabytes.
 */
export async function createBackup({
  db,
  key,
  appVersion,
  schemaVersion,
  now = new Date(),
}: BackupInput): Promise<{ bytes: Uint8Array; manifest: Manifest }> {
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  const rowCounts: Record<string, number> = {};
  let fileCount = 0;
  let embeddingModel: string | null = null;

  await db.transaction(async (tx) => {
    for (const spec of EXPORTED) {
      const rows = ((await tx.select().from(spec.table)) as Row[]).filter(
        (row) => spec.keep?.(row) ?? true,
      );
      if (spec.name === "profile") {
        embeddingModel = (rows[0]?.embeddingModel as string | null | undefined) ?? null;
      }
      const cleaned = rows.map((row) => {
        const copy = { ...row };
        for (const column of spec.omit ?? []) delete copy[column];
        if (spec.blob) {
          entries[`${spec.blob.folder}/${String(row.id)}`] = [
            new Uint8Array(row[spec.blob.column] as Buffer),
            { level: 0 }, // resumes are PDFs and DOCX: already compressed
          ];
          fileCount += 1;
        }
        return copy;
      });
      rowCounts[spec.name] = cleaned.length;
      entries[`tables/${spec.name}.json`] = [
        new TextEncoder().encode(JSON.stringify(cleaned)),
        { level: 6 },
      ];
    }
  });

  const payload = zipSync(entries);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const manifest: Manifest = {
    format_version: BACKUP_FORMAT_VERSION,
    app_version: appVersion,
    schema_version: schemaVersion,
    created_at: now.toISOString(),
    embedding_model: embeddingModel,
    row_counts: rowCounts,
    file_count: fileCount,
    kdf_salt: salt.toString("hex"),
    iv: iv.toString("hex"),
    payload_sha256: createHash("sha256").update(payload).digest("hex"),
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const ciphertext = encryptPayload(payload, deriveBackupKey(key, salt), iv, manifestBytes);

  const bytes = zipSync({
    "manifest.json": [manifestBytes, { level: 0 }],
    "payload.enc": [ciphertext, { level: 0 }],
  });
  return { bytes, manifest };
}
