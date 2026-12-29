import { Analytics } from "@vercel/analytics/next";
import { isDemo } from "../demo";

/**
 * Only the hosted demo: a local install must send nothing, and /_vercel exists only there. Not in the
 * root layout, so it never loads with the browser edition at /app (ADR 0021).
 */
export const SiteAnalytics = () => (isDemo() && process.env.VERCEL === "1" ? <Analytics /> : null);
