import { restoreState } from "../../../../backup/restore-state";
import { dataDir } from "../../../../data-dir";
import { loadRestoreTask } from "../../../../db/repositories/bound";

const headers = { "Cache-Control": "no-store" };

/**
 * Where a restore stands, for the page to poll. A small JSON answer, so that while the app restarts
 * to apply a restore the page can wait for the server instead of navigating to an error page.
 */
export async function GET(request: Request) {
  if (process.env.DEMO_MODE === "1") {
    return Response.json({ error: "Not available in the demo." }, { status: 403, headers });
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "Forbidden" }, { status: 403, headers });
  }
  return Response.json(restoreState(await loadRestoreTask(), dataDir()), { headers });
}
