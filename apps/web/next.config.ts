import type { NextConfig } from "next";

// Env is loaded by the launcher (scripts/launcher.ts) before Next starts: Next has already cached
// its own loadEnvConfig call for apps/web by the time this file runs, so loading the root here is a no-op.
const config: NextConfig = {
  agentRules: false,
  transpilePackages: ["@jat/shared"],
  // No page may be put in a frame, where another page could steer clicks onto the app's own buttons
  // (ADR 0003).
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
  ],
  // Resume uploads are capped at 10 MB (src/resume/inspect.ts) and backups at 100 MB
  // (src/backup/upload.ts); the defaults (1 MB for Server Actions, 10 MB buffered by the proxy)
  // would cut a large file off before the app sees it.
  experimental: {
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "101mb",
  },
};

export default config;
