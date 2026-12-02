import { clipPayloadSchema } from "@jat/shared/clip";
import { ingestToBacklog } from "../db/repositories/backlog";
import type { Executor } from "../db/repositories/executor";
import { verifyClipToken } from "../db/repositories/settings";
import { clipHeaders, isExtensionOrigin } from "./origin";

/** Room for a 50,000 character description in any script, and little else. */
export const MAX_CLIP_BYTES = 256 * 1024;

/** The body as text, or null once it passes the limit. `Content-Length` is not trusted. */
async function readLimited(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The CORS preflight the browser sends before a clip. */
export function clipPreflight(request: Request): Response {
  const origin = request.headers.get("origin");
  if (!isExtensionOrigin(origin)) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      ...clipHeaders(origin),
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "authorization, content-type",
    },
  });
}

/**
 * `POST /api/clips` (ADR 0007): the one way in from outside the app's own pages. It needs both the
 * extension's origin and the pairing token, reads nothing back but the outcome, and hands the clip to
 * `ingestToBacklog`. There is no `sec-fetch-site` check: an extension is never same-origin.
 */
export async function receiveClip(
  db: Executor,
  request: Request,
  now = Date.now(),
): Promise<Response> {
  const origin = request.headers.get("origin");
  const answer = (status: number, body: Record<string, unknown>) =>
    Response.json(body, { status, headers: clipHeaders(origin) });

  if (!isExtensionOrigin(origin)) return answer(403, { error: "Origin not allowed." });
  const token = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token || !(await verifyClipToken(db, token))) {
    return answer(401, { error: "The pairing code is missing, wrong or revoked." });
  }

  const text = await readLimited(request, MAX_CLIP_BYTES);
  if (text === null) return answer(413, { error: "The clip is too large." });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(422, { status: "invalid", reason: "The clip is not valid JSON." });
  }
  const clip = clipPayloadSchema.safeParse(body);
  if (!clip.success) {
    const field = clip.error.issues[0]?.path.join(".") || "clip";
    return answer(422, { status: "invalid", field, reason: `The field ${field} is not valid.` });
  }

  const result = await ingestToBacklog(
    db,
    { sourceType: "CLIPPER", sourceUrl: clip.data.source_url, candidate: clip.data.candidate },
    now,
  );
  if (result.status === "invalid") return answer(422, { ...result });
  // A clip is never ignored as rejected, so "ignored" means a job entered by hand has this address.
  const isJob = result.status === "ignored" || ("target" in result && result.target === "posting");
  return answer(200, {
    status: result.status,
    reason: "reason" in result ? result.reason : undefined,
    target: "target" in result ? result.target : undefined,
    href: `${isJob ? "/jobs" : "/backlog"}/${result.id}`,
  });
}
