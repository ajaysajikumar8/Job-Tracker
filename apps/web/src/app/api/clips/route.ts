import { clipPreflight } from "../../../clips/receive";
import { handleClipRequest } from "../../../db/repositories/bound";
import { assertWritable } from "../../../write-guard";

export async function POST(request: Request) {
  try {
    assertWritable();
  } catch {
    return Response.json({ error: "Not available in the demo." }, { status: 403 });
  }
  return handleClipRequest(request);
}

export function OPTIONS(request: Request) {
  return clipPreflight(request);
}
