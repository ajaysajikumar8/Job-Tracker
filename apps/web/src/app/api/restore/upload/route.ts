import { handleUpload } from "../../../../backup/upload";
import { dataDir } from "../../../../data-dir";
import { assertWritable } from "../../../../write-guard";

/**
 * Receives a backup to restore, streams it to `data/restore/` and returns its name. Nothing is
 * restored here: the Server Action that follows queues the worker task. The passcode gate joins
 * when the passcode exists (ADR 0003 amendment, 2026-11-24).
 */
export async function POST(request: Request) {
  try {
    assertWritable();
  } catch {
    return Response.json({ error: "Not available in the demo." }, { status: 403 });
  }
  return handleUpload(dataDir(), request);
}
