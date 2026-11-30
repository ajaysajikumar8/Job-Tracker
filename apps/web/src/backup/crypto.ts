import { createCipheriv, createDecipheriv, hkdfSync } from "node:crypto";
import { BackupKeyError } from "./errors";

const INFO = "job-application-tracker backup v1";
const TAG_BYTES = 16;

/** The recovery key is 32 bytes written as 64 hex characters (ADR 0009). */
export function parseRecoveryKey(key: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(key))
    throw new RangeError("The recovery key must be 64 hex characters.");
  return Buffer.from(key, "hex");
}

/** A per-backup key derived from the recovery key and the salt in the manifest. */
export function deriveBackupKey(recoveryKey: string, salt: Uint8Array): Buffer {
  return Buffer.from(hkdfSync("sha256", parseRecoveryKey(recoveryKey), salt, INFO, 32));
}

/** AES-256-GCM. The result is the ciphertext followed by the 16-byte tag. */
export function encryptPayload(
  plaintext: Uint8Array,
  key: Buffer,
  iv: Uint8Array,
  aad: Uint8Array,
): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/**
 * Plaintext is returned only after the tag has verified, so a wrong key or an edited file gives
 * nothing to parse. (The whole payload is in memory, so one pass does what ADR 0008's two passes
 * do for a stream.)
 */
export function decryptPayload(
  data: Uint8Array,
  key: Buffer,
  iv: Uint8Array,
  aad: Uint8Array,
): Buffer {
  if (data.length < TAG_BYTES) throw new BackupKeyError();
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(data.subarray(data.length - TAG_BYTES)));
  try {
    return Buffer.concat([
      decipher.update(data.subarray(0, data.length - TAG_BYTES)),
      decipher.final(),
    ]);
  } catch {
    throw new BackupKeyError();
  }
}
