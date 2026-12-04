import { clipHeaders } from "../../../clips/origin";

/**
 * Lets the extension tell "app not running" apart from other failures (ADR 0007). It says nothing
 * else: no version, no counts. Read at request time so DEMO_MODE is never baked into a build.
 */
export function GET(request: Request) {
  const headers = clipHeaders(request.headers.get("origin"));
  if (process.env.DEMO_MODE === "1") return Response.json({ ok: false }, { status: 403, headers });
  return Response.json({ ok: true }, { headers });
}
