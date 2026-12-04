import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Plain Manifest V3 (ADR 0007): `public/` holds the manifest, each page is an HTML entry. The
// build in `dist/` is what Chrome loads unpacked.
export default defineConfig({
  plugins: [react()],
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
