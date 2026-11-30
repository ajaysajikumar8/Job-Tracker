import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

function status(host: string | null) {
  const headers = new Headers();
  if (host !== null) headers.set("host", host);
  return proxy(new NextRequest("http://localhost:4817/", { headers })).status;
}

afterEach(() => vi.unstubAllEnvs());

describe("proxy host allow-list", () => {
  it.each([
    "localhost",
    "localhost:4817",
    "LOCALHOST:4817",
    "127.0.0.1",
    "127.0.0.1:4817",
    "[::1]",
    "[::1]:4817",
  ])("allows %s", (host) => {
    expect(status(host)).toBe(200);
  });

  it.each([
    "evil.example",
    "evil.example:4817",
    "localhost.evil.com",
    "127.0.0.1.nip.io",
    "0.0.0.0:4817",
    "192.168.1.20:4817",
    "[::2]:4817",
    "",
  ])("rejects %j", (host) => {
    expect(status(host)).toBe(403);
  });

  it("rejects a request with no Host header", () => {
    const request = new NextRequest("http://localhost:4817/");
    request.headers.delete("host");
    expect(proxy(request).status).toBe(403);
  });

  it("serves a foreign host under DEMO_MODE=1", () => {
    vi.stubEnv("DEMO_MODE", "1");
    expect(status("demo.example.com")).toBe(200);
  });

  it.each(["true", "0", ""])("keeps the check on when DEMO_MODE=%j", (value) => {
    vi.stubEnv("DEMO_MODE", value);
    expect(status("demo.example.com")).toBe(403);
  });
});
