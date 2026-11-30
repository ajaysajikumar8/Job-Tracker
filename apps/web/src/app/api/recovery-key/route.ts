import { parseEnv } from "../../../env";
import { assertWritable } from "../../../write-guard";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 5;
let recent: number[] = [];

const respond = (body: unknown, status: number, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * Reveals the recovery key (ADR 0009). POST only, so it is never prefetched or cached; the key is in
 * no page and no bundle. At most 5 requests a minute per process. The passcode gate joins this
 * handler when the passcode item is built (ADR 0003 amendment, 2026-11-24).
 */
export async function POST(request: Request) {
  try {
    assertWritable();
  } catch {
    return respond({ error: "Not available in the demo." }, 403);
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return respond({ error: "Forbidden" }, 403);

  const now = Date.now();
  recent = recent.filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) {
    const wait = Math.ceil((WINDOW_MS - (now - (recent[0] ?? now))) / 1000);
    return respond({ error: "Too many attempts. Try again shortly." }, 429, {
      "Retry-After": String(wait),
    });
  }
  recent.push(now);

  const env = parseEnv(process.env);
  if (env.DEMO_MODE) return respond({ error: "Not available in the demo." }, 403);
  return respond({ key: env.RECOVERY_KEY }, 200);
}
