import { describe, expect, it, vi } from "vitest";
import {
  appLink,
  checkHealth,
  hostPattern,
  looksLikePairingCode,
  normalizeAppUrl,
  sendClip,
  testConnection,
} from "./api";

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

describe("sendClip", () => {
  const payload = { clip_id: "x", source_url: "https://jobs.example.test/1", candidate: {} };
  const answering = (status: number, body: unknown) =>
    vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it("reads a delivered clip", async () => {
    const fetcher = answering(200, { status: "updated", target: "posting", href: "/jobs/a1" });
    expect(await sendClip(APP, "code", payload, fetcher)).toEqual({
      kind: "delivered",
      status: "updated",
      target: "posting",
      href: "/jobs/a1",
    });
  });

  it.each([
    [200, {}, "not_the_app"],
    [401, {}, "wrong_code"],
    [403, { error: "Origin not allowed." }, "wrong_origin"],
    [403, { error: "Not available in the demo." }, "demo"],
    [413, {}, "too_large"],
    [422, { status: "invalid", reason: "No." }, "invalid"],
    [500, "oops", "app_error"],
  ])("reads %i %j as %s", async (status, body, kind) => {
    expect(await sendClip(APP, "code", payload, answering(status, body))).toMatchObject({ kind });
  });

  it("counts an answer cut off on the way as unreachable, so it is retried", async () => {
    const cut = { status: 200, text: () => Promise.reject(new TypeError("network")) };
    const fetcher = vi.fn().mockResolvedValue(cut);
    expect(await sendClip(APP, "code", payload, fetcher)).toEqual({ kind: "unreachable" });
  });
});

describe("checkHealth", () => {
  it.each([
    [200, { ok: true }, "ok"],
    [403, { ok: false }, "demo"],
    [200, {}, "down"],
    [404, {}, "down"],
  ])("reads %i %j as %s", async (status, body, health) => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    expect(await checkHealth(APP, fetcher)).toBe(health);
  });

  it("is down when nothing answers", async () => {
    expect(await checkHealth(APP, vi.fn().mockRejectedValue(new Error()))).toBe("down");
  });
});

describe("appLink", () => {
  it("follows the app's job and Backlog pages and nothing else", () => {
    expect(appLink(APP, "/jobs/a-1")).toBe(`${APP}/jobs/a-1`);
    expect(appLink(APP, "/backlog/b_2")).toBe(`${APP}/backlog/b_2`);
    for (const href of [undefined, "https://evil.test", "//evil.test", "/settings", "/jobs/../x"]) {
      expect(appLink(APP, href)).toBeNull();
    }
  });
});
