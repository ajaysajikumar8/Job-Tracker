/** True in the public read-only demo (ADR 0002). Exactly `"1"`, the same test the proxy uses. */
export const isDemo = () => process.env.DEMO_MODE === "1";

/** The public demo's address, for canonical links, the sitemap and structured data. */
export const SITE_URL = "https://open-job-tracker.vercel.app";

export const REPO = "https://github.com/ajaysajikumar8/Job-Tracker";
