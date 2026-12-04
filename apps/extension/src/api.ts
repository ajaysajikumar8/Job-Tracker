// Talking to the local app (ADR 0007). Pure apart from `fetch`, so it is tested without a browser.
import type { ClipPayload } from "@jat/shared/clip";

export const DEFAULT_APP_URL = "http://127.0.0.1:4817";

const THIS_COMPUTER = new Set(["localhost", "127.0.0.1"]);

/**
 * The app's address as an origin, or null if the extension may not send there: plain http only to
 * this computer, and elsewhere only a tailnet name over https (ADR 0011).
 */
export function normalizeAppUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && THIS_COMPUTER.has(url.hostname);
  const tailnet = url.protocol === "https:" && url.hostname.endsWith(".ts.net");
  return local || tailnet ? url.origin : null;
}

/** The host permission an address needs. Match patterns carry no port. */
export function hostPattern(appUrl: string): string {
  const { protocol, hostname } = new URL(appUrl);
  return `${protocol}//${hostname}/*`;
}

/** What the app makes: 32 random bytes in base64url. */
export const looksLikePairingCode = (code: string) => /^[A-Za-z0-9_-]{43}$/.test(code);

export type Failure =
  | "unreachable"
  | "app_error"
  | "wrong_code"
  | "wrong_origin"
  | "demo"
  | "too_large"
  | "invalid"
  | "not_the_app";

const CLIP_STATUSES = ["created", "restored", "updated", "unchanged", "ignored"] as const;

export type SendResult =
  | {
      kind: "delivered";
      status: (typeof CLIP_STATUSES)[number];
      target?: "backlog" | "posting";
      href?: string;
    }
  | { kind: Failure; reason?: string };

type Body = Record<string, unknown>;

async function request(url: string, init: RequestInit, fetcher: typeof fetch, timeoutMs: number) {
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body: Body = {};
  try {
    body = Object(JSON.parse(text));
  } catch {
    // Not the app's answer; the status decides.
  }
  return { status: response.status, body };
}

async function postClip(
  appUrl: string,
  code: string,
  json: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<SendResult> {
  let answer: Awaited<ReturnType<typeof request>>;
  try {
    answer = await request(
      `${appUrl}/api/clips`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${code}`, "content-type": "application/json" },
        body: json,
      },
      fetcher,
      timeoutMs,
    );
  } catch {
    return { kind: "unreachable" };
  }
  const { status, body } = answer;
  const outcome = CLIP_STATUSES.find((value) => value === body.status);
  if (status === 200 && outcome) {
    return {
      kind: "delivered",
      status: outcome,
      target: body.target === "posting" || body.target === "backlog" ? body.target : undefined,
      href: typeof body.href === "string" ? body.href : undefined,
    };
  }
  if (status === 401) return { kind: "wrong_code" };
  if (status === 403) {
    return { kind: String(body.error).includes("demo") ? "demo" : "wrong_origin" };
  }
  if (status === 413) return { kind: "too_large" };
  if (status === 422 && body.status === "invalid") {
    return { kind: "invalid", reason: typeof body.reason === "string" ? body.reason : undefined };
  }
  return { kind: status >= 500 ? "app_error" : "not_the_app" };
}

export const sendClip = (
  appUrl: string,
  code: string,
  payload: ClipPayload,
  fetcher: typeof fetch = fetch,
  timeoutMs = 10_000,
) => postClip(appUrl, code, JSON.stringify(payload), fetcher, timeoutMs);

export type ConnectionResult =
  | "paired"
  | "wrong_code"
  | "wrong_origin"
  | "demo"
  | "app_error"
  | "not_the_app"
  | "unreachable";

/**
 * Checks the address and the code by sending an empty clip. The app checks the origin, then the
 * code, then the body, so "that clip is invalid" means both were accepted, and nothing is stored.
 */
export async function testConnection(
  appUrl: string,
  code: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<ConnectionResult> {
  const result = await postClip(appUrl, code, "{}", fetcher, timeoutMs);
  if (result.kind === "invalid") return "paired";
  if (result.kind === "delivered" || result.kind === "too_large") return "not_the_app";
  return result.kind;
}

export type Health = "ok" | "demo" | "down";

/** `GET /api/health`, for the popup's status line. */
export async function checkHealth(
  appUrl: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<Health> {
  try {
    const { status, body } = await request(`${appUrl}/api/health`, {}, fetcher, timeoutMs);
    if (status === 200 && body.ok === true) return "ok";
    return status === 403 && body.ok === false ? "demo" : "down";
  } catch {
    return "down";
  }
}

/** The page in the app an answer points to. Only the app's own two kinds of link are followed. */
export function appLink(appUrl: string, href: string | undefined): string | null {
  return href && /^\/(backlog|jobs)\/[\w-]+$/.test(href) ? `${appUrl}${href}` : null;
}
