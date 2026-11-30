import { z } from "zod";
import { BackupFormatError } from "./errors";

export const BACKUP_FORMAT_VERSION = 1;

const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));

/**
 * The plaintext half of a backup (ADR 0008). It holds no personal data. Its exact bytes are the
 * additional authenticated data of the payload, so editing any field makes decryption fail.
 */
export const manifestSchema = z.strictObject({
  format_version: z.literal(BACKUP_FORMAT_VERSION),
  app_version: z.string().min(1).max(64),
  /** The number of Drizzle migrations the exporting database had applied. */
  schema_version: z.number().int().nonnegative(),
  created_at: z.iso.datetime(),
  embedding_model: z.string().nullable(),
  row_counts: z.record(z.string(), z.number().int().nonnegative()),
  file_count: z.number().int().nonnegative(),
  kdf_salt: hex(16),
  iv: hex(12),
  /** SHA-256 of the plaintext payload archive, checked after decryption. */
  payload_sha256: hex(32),
});
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(bytes: Uint8Array): Manifest {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new BackupFormatError("The backup's manifest is not readable.");
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    const version = (json as { format_version?: unknown } | null)?.format_version;
    throw new BackupFormatError(
      version !== undefined && version !== BACKUP_FORMAT_VERSION
        ? "This backup was made by a different version of the app."
        : "The backup's manifest is not valid.",
    );
  }
  return parsed.data;
}
