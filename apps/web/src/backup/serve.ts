import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { BACKUP_NAME, backupsDir, PRE_RESTORE_NAME } from "./files";

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Streams one backup as a download. The name must be one this app wrote (no path can get through),
 * and a request made by another site's page is refused. Passcode gating joins when the passcode
 * exists (ADR 0003 amendment, 2026-11-24).
 */
export async function serveBackup(
  dataDir: string,
  name: string,
  requestHeaders: Headers,
): Promise<Response> {
  const site = requestHeaders.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return refuse(403, "Forbidden");
  if (!BACKUP_NAME.test(name) && !PRE_RESTORE_NAME.test(name)) return refuse(404, "Not found");

  const path = join(backupsDir(dataDir), name);
  let size: number;
  try {
    size = (await stat(/*turbopackIgnore: true*/ path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return refuse(404, "Not found");
    throw error;
  }
  return new Response(
    Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ path)) as ReadableStream,
    {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(size),
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    },
  );
}
