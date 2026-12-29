import { z } from "zod";
import { isJob, type LocalRecord, recordsSchema } from "./schema";

// An export is JSON with a readable header and an AES-256-GCM body (ADR 0021). WebCrypto only.

/** Far above what a real tracker needs; writing and reading both enforce it. */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;
const FORMAT = "jat-export";
const VERSION = 1;
const INFO = "job-application-tracker browser export v1";

/** Its message is written for the user. */
export class ExportFileError extends Error {
  override name = "ExportFileError";
}

const NOT_OURS = "This is not a tracker export, or it is incomplete.";

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));
const headerSchema = z.strictObject({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  salt: hex(16),
  iv: hex(12),
  data: z.base64(),
});

export const generateRecoveryKey = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export function normaliseKey(input: string): string {
  const key = input.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(key)) {
    throw new ExportFileError("The recovery key is 64 characters, using 0 to 9 and a to f.");
  }
  return key;
}

async function deriveKey(recoveryKey: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey(
    "raw",
    fromHex(normaliseKey(recoveryKey)),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(INFO) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const algorithm = (iv: Uint8Array<ArrayBuffer>) => ({
  name: "AES-GCM",
  iv,
  additionalData: new TextEncoder().encode(`${FORMAT}|${VERSION}`),
});

export async function sealExport(
  records: LocalRecord[],
  recoveryKey: string,
  now: number,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const own = records.filter((record) => !(isJob(record) && record.sample));
  const body = new TextEncoder().encode(JSON.stringify({ exportedAt: now, records: own }));
  const data = await crypto.subtle.encrypt(algorithm(iv), await deriveKey(recoveryKey, salt), body);
  const file = JSON.stringify({
    format: FORMAT,
    version: VERSION,
    salt: toHex(salt),
    iv: toHex(iv),
    data: toBase64(new Uint8Array(data)),
  });
  if (file.length > MAX_FILE_BYTES) {
    throw new ExportFileError("Your data is too large to export. Delete some long notes first.");
  }
  return file;
}

function parseHeader(file: string) {
  if (file.length > MAX_FILE_BYTES) throw new ExportFileError("This file is too large.");
  let json: unknown;
  try {
    json = JSON.parse(file);
  } catch {
    throw new ExportFileError(NOT_OURS);
  }
  const parsed = headerSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const { format, version } = (json ?? {}) as { format?: unknown; version?: unknown };
  throw new ExportFileError(
    format === FORMAT && typeof version === "number" && version > VERSION
      ? "This file was made by a newer version. Reload this page and try again."
      : NOT_OURS,
  );
}

/** The whole file is checked before anything is returned, so a bad one changes nothing. */
export async function openExport(file: string, recoveryKey: string): Promise<LocalRecord[]> {
  const header = parseHeader(file);
  const key = await deriveKey(recoveryKey, fromHex(header.salt));
  let body: ArrayBuffer;
  try {
    body = await crypto.subtle.decrypt(algorithm(fromHex(header.iv)), key, fromBase64(header.data));
  } catch {
    throw new ExportFileError("The recovery key is wrong, or the file is damaged.");
  }
  const parsed = z
    .strictObject({ exportedAt: z.number(), records: recordsSchema })
    .safeParse(JSON.parse(new TextDecoder().decode(body)));
  if (!parsed.success) throw new ExportFileError("The file's contents are not valid.");
  return parsed.data.records.filter((record) => !(isJob(record) && record.sample));
}
