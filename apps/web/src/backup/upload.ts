import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { restoreDir } from "./restore";

/** A backup is single-user data plus resumes of at most 10 MB each: well under this. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export class UploadTooLargeError extends Error {
  override name = "UploadTooLargeError";
}

/** Counts bytes as they pass and fails the stream at the limit, so an oversized upload never fills the disk. */
function limit(maxBytes: number) {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) callback(new UploadTooLargeError());
      else callback(null, chunk);
    },
  });
}

/** Streams an upload to `data/restore/upload-<id>.zip` without holding it in memory. */
export async function saveUpload(
  dataDir: string,
  body: ReadableStream<Uint8Array> | null,
  maxBytes = MAX_UPLOAD_BYTES,
): Promise<{ name: string; size: number }> {
  if (!body) throw new RangeError("No file was sent.");
  const dir = restoreDir(dataDir);
  await mkdir(dir, { recursive: true });
  const name = `upload-${randomUUID()}.zip`;
  const path = join(dir, name);
  const out = createWriteStream(path, { flags: "wx" });
  let size = 0;
  try {
    await pipeline(
      Readable.fromWeb(body as never),
      limit(maxBytes),
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length;
          callback(null, chunk);
        },
      }),
      out,
    );
    if (size === 0) throw new RangeError("No file was sent.");
    return { name, size };
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
}

const json = (body: unknown, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The upload request: same-origin only, refused up front when it declares more than the limit, and
 * cut off while streaming when it lies about its size.
 */
export async function handleUpload(
  dataDir: string,
  request: Request,
  maxBytes = MAX_UPLOAD_BYTES,
): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return json({ error: "Forbidden" }, 403);

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return json(
      { error: `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` },
      413,
    );
  }
  try {
    const saved = await saveUpload(dataDir, request.body, maxBytes);
    return json({ upload: saved.name, size: saved.size }, 200);
  } catch (error) {
    if (error instanceof UploadTooLargeError) {
      return json(
        { error: `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` },
        413,
      );
    }
    if (error instanceof RangeError) return json({ error: error.message }, 400);
    return json({ error: "The file could not be saved." }, 500);
  }
}
