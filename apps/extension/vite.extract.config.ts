import { defineConfig } from "vite";

// The page reader is injected on click, so it is one self-contained script: no imports at run time.
// Built after the main build, into the same `dist/`.
export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: false,
    lib: {
      entry: "src/extract/entry.ts",
      formats: ["iife"],
      name: "jobTrackerExtract",
      fileName: () => "extract.js",
    },
  },
});
