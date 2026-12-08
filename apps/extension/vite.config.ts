import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The bundled fonts are under the SIL OFL, which requires the licence text to travel with them, so
// any zip or signed build of `dist/` carries it.
const FONT_PACKAGES = ["bricolage-grotesque", "jetbrains-mono", "source-sans-3"];
const fontLicences: Plugin = {
  name: "font-licences",
  generateBundle() {
    for (const name of FONT_PACKAGES) {
      this.emitFile({
        type: "asset",
        fileName: `licenses/${name}.txt`,
        source: readFileSync(
          new URL(`./node_modules/@fontsource/${name}/LICENSE`, import.meta.url),
        ),
      });
    }
  },
};

// Plain Manifest V3 (ADR 0007): `public/` holds the manifest, each page is an HTML entry. The
// build in `dist/` is what Chrome loads unpacked.
export default defineConfig({
  plugins: [react(), fontLicences],
  build: {
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: { options: "options.html", popup: "popup.html", background: "src/background.ts" },
      // The manifest names the worker, so its file name must not carry a hash.
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
});
