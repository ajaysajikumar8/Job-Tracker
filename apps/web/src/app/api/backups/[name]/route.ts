import { serveBackup } from "../../../../backup/serve";
import { dataDir } from "../../../../data-dir";

/** Downloads one finished backup from `data/backups/`. Not available in the demo. */
export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
  if (process.env.DEMO_MODE === "1") {
    return new Response("Not available in the demo.", { status: 403 });
  }
  const { name } = await context.params;
  return serveBackup(dataDir(), name, request.headers);
}
