import { describe, expect, it } from "vitest";
import { isThisComputer, serverOf } from "./address";

describe("isThisComputer", () => {
  it.each([
    "http://localhost:11434/v1",
    "http://LOCALHOST/v1",
    "http://127.0.0.1:11434/v1",
    "http://127.1/v1",
    "http://[::1]:11434/v1",
    "http://host.docker.internal:11434/v1",
  ])("is true for %s", (address) => {
    expect(isThisComputer(address)).toBe(true);
  });

  it.each([
    "https://models.example/v1",
    "http://192.168.1.20:11434/v1",
    "http://localhost@models.example/v1",
    "http://localhost.models.example/v1",
    "http://127.0.0.1.models.example/v1",
    "http://0.0.0.0:11434/v1",
    "ftp://localhost/v1",
    "localhost:11434",
    "",
  ])("is false for %j", (address) => {
    expect(isThisComputer(address)).toBe(false);
  });
});

describe("serverOf", () => {
  it("is the scheme, host and port, so a path does not matter", () => {
    expect(serverOf("https://a.example/v1/")).toBe(serverOf("https://a.example/v2"));
    expect(serverOf("https://a.example:443/v1")).toBe(serverOf("https://a.example/v1"));
  });

  it("tells apart another host, port or scheme", () => {
    const base = serverOf("https://a.example/v1");
    for (const other of [
      "https://b.example/v1",
      "https://a.example:8443/v1",
      "http://a.example/v1",
    ])
      expect(serverOf(other)).not.toBe(base);
  });

  it("keeps an address it cannot read as it is", () => {
    expect(serverOf("not an address")).toBe("not an address");
    expect(serverOf("data:text/plain,a")).toBe("data:text/plain,a");
  });
});
