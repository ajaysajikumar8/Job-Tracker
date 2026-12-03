// Talking to the local app (ADR 0007). Pure apart from `fetch`, so it is tested without a browser.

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
  let response: Response;
  try {
    response = await fetcher(`${appUrl}/api/clips`, {
      method: "POST",
      headers: { authorization: `Bearer ${code}`, "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return "unreachable";
  }
  const body: { status?: unknown; error?: unknown } = await response.json().catch(() => ({}));
  if (response.status === 422 && body.status === "invalid") return "paired";
  if (response.status === 401) return "wrong_code";
  if (response.status === 403) {
    return String(body.error).includes("demo") ? "demo" : "wrong_origin";
  }
  return response.status >= 500 ? "app_error" : "not_the_app";
}
