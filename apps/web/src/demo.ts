/** True in the public read-only demo (ADR 0002). Exactly `"1"`, the same test the proxy uses. */
export const isDemo = () => process.env.DEMO_MODE === "1";
