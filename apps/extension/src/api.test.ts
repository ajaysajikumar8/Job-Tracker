import { describe, expect, it, vi } from "vitest";
import { hostPattern, looksLikePairingCode, normalizeAppUrl, testConnection } from "./api";

const APP = "http://127.0.0.1:4817";

describe("normalizeAppUrl", () => {
  it("keeps the origin of an address on this computer or on a tailnet", () => {
    expect(normalizeAppUrl(" http://127.0.0.1:4817/settings ")).toBe(APP);
    expect(normalizeAppUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeAppUrl("https://box.tail1234.ts.net/")).toBe("https://box.tail1234.ts.net");
  });

  it.each([
    "127.0.0.1:4817",
    "https://example.test",
    "http://box.tail1234.ts.net",
    "http://127.0.0.1.example.test",
    "https://evil-ts.net",
    "javascript:alert(1)",
    "",
  ])("refuses %s", (input) => {
    expect(normalizeAppUrl(input)).toBeNull();
  });

  it("asks for host access without a port", () => {
    expect(hostPattern(APP)).toBe("http://127.0.0.1/*");
  });
});

describe("looksLikePairingCode", () => {
  it("takes the app's 43 characters and nothing else", () => {
    expect(looksLikePairingCode("a".repeat(43))).toBe(true);
    expect(looksLikePairingCode("a".repeat(42))).toBe(false);
    expect(looksLikePairingCode(`${"a".repeat(42)} `)).toBe(false);
  });
});

describe("testConnection", () => {
  const answering = (status: number, body: unknown) =>
    vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));

  it("sends an empty clip with the code", async () => {
    const fetcher = answering(422, { status: "invalid" });
    expect(await testConnection(APP, "code", fetcher)).toBe("paired");
    expect(fetcher).toHaveBeenCalledWith(
      `${APP}/api/clips`,
      expect.objectContaining({
        method: "POST",
        body: "{}",
        headers: expect.objectContaining({ authorization: "Bearer code" }),
      }),
    );
  });

  it.each([
    [401, { error: "x" }, "wrong_code"],
    [403, { error: "Origin not allowed." }, "wrong_origin"],
    [403, { error: "Not available in the demo." }, "demo"],
    [500, {}, "app_error"],
    [404, {}, "not_the_app"],
    [422, { message: "another server" }, "not_the_app"],
    [200, {}, "not_the_app"],
  ])("reads %i %j as %s", async (status, body, result) => {
    expect(await testConnection(APP, "code", answering(status, body))).toBe(result);
  });

  it("says unreachable when nothing answers", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    expect(await testConnection(APP, "code", fetcher)).toBe("unreachable");
  });
});
