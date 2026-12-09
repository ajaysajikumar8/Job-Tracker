import { existsSync } from "node:fs";
import { EXTENSION_PUBLIC_KEY } from "@jat/shared/extension";
import { describe, expect, it } from "vitest";
import manifest from "../public/manifest.json";
import { DEFAULT_APP_URL, hostPattern } from "./api";

describe("the manifest", () => {
  it("carries the shared public key, so Chrome gives the id the app allows", () => {
    expect(manifest.key).toBe(EXTENSION_PUBLIC_KEY);
  });

  it("reaches this computer only, and declares no script for every page", () => {
    expect(manifest.host_permissions).toEqual(["http://localhost/*", "http://127.0.0.1/*"]);
    expect(manifest.host_permissions).toContain(hostPattern(DEFAULT_APP_URL));
    expect(manifest.optional_host_permissions).toEqual(["https://*.ts.net/*"]);
    expect(JSON.stringify(manifest)).not.toContain("<all_urls>");
    expect(manifest).not.toHaveProperty("content_scripts");
  });

  it("has a toolbar popup and a background worker, which the build puts under these names", () => {
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
  });

  it("names icon files that exist, for the extensions page and the toolbar", () => {
    const named = [
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
    ];
    expect(named.length).toBeGreaterThan(0);
    for (const path of named) {
      expect(existsSync(new URL(`../public/${path}`, import.meta.url)), path).toBe(true);
    }
  });
});
