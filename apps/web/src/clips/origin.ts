import { EXTENSION_ID } from "@jat/shared/extension";

const CHROME_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
/** Firefox gives every install its own random id, so there the pairing token is the only gate. */
const FIREFOX_ORIGIN = /^moz-extension:\/\/[0-9a-f-]{36}$/;

export const isExtensionOrigin = (origin: string | null): origin is string =>
  origin !== null && (origin === CHROME_ORIGIN || FIREFOX_ORIGIN.test(origin));

/** Response headers; the CORS ones only ever name the extension's own origin, never `*`. */
export function clipHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = { "Cache-Control": "no-store", Vary: "Origin" };
  if (isExtensionOrigin(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
