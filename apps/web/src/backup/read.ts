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

type ZipRules = {
  accept: (name: string) => boolean;
  maxBytes: (name: string) => number;
  total?: number;
  maxFiles?: number;
  /** Refuses compressed entries, so that nothing has to be inflated. */
  storedOnly?: boolean;
};

/**
 * Unzips an archive that keeps to the rules. It stops at the first entry that does not: a ZIP's
 * directory can list millions of entries, or claim sizes that are not true.
 */
function unzipChecked(data: Uint8Array, rules: ZipRules): Record<string, Uint8Array> {
  const seen = new Set<string>();
  let files = 0;
  let packed = 0;
  let size = 0;
  const refuse = (problem: string): never => {
    throw new BackupFormatError(`The backup ${problem}.`);
  };
  try {
    return unzipSync(data, {
      filter({ name, compression, size: packedSize, originalSize }) {
        if (!rules.accept(name)) refuse(`contains an unexpected entry (${name.slice(0, 80)})`);
        if (seen.has(name)) refuse("repeats an entry");
        seen.add(name);
        if (FILE_ENTRY.test(name) && ++files > (rules.maxFiles ?? 0))
          refuse("holds more files than it declares");
        const stored = compression === 0;
        if (rules.storedOnly && !stored)
          refuse("has been zipped again: restore the file as the app made it");
        // A stored entry is copied by its packed size, so the stated size has to agree with it.
        if (stored && packedSize !== originalSize)
          refuse("contains an entry that misstates its size");
        // Entries of a real archive never share bytes.
        packed += packedSize;
        if (packed > data.length) refuse("contains entries that share data");
        if (originalSize > rules.maxBytes(name)) refuse("contains an entry that is too large");
        size += originalSize;
        if (size > (rules.total ?? Number.POSITIVE_INFINITY))
          refuse("contains more data than a backup can hold");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof BackupFormatError) throw error;
    throw new BackupFormatError("The file is not a backup.");
  }
}

/** The plaintext half: manifest and encrypted payload. Needs no key, so a newer or foreign backup is refused early. */
export function readBackup(bytes: Uint8Array): {
  manifest: Manifest;
  manifestBytes: Uint8Array;
  ciphertext: Uint8Array;
} {
  // No key yet, so nothing is inflated: a backup's two outer entries are written uncompressed.
  const entries = unzipChecked(bytes, {
    accept: (name) => OUTER.has(name),
    maxBytes: (name) => (name === "manifest.json" ? MAX_MANIFEST_BYTES : MAX_PAYLOAD_BYTES),
    storedOnly: true,
  });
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

  const entries = unzipChecked(payload, {
    accept: (name) => TABLE_ENTRY.has(name) || FILE_ENTRY.test(name),
    maxBytes: () => maxUncompressedBytes,
    total: maxUncompressedBytes,
    maxFiles: manifest.file_count,
  });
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
