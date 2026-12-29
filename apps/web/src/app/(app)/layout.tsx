import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppShell } from "../../components/shell/app-shell";
import { SiteAnalytics } from "../../components/site-analytics";
import { loadKeyConfirmed } from "../../db/repositories/bound";

/** The screens hold invented data in the demo, so search engines skip them. */
export const metadata = { robots: { index: false } };

/**
 * The first-run gate (ADR 0009): nothing in the app renders until the user has confirmed the recovery
 * key is saved. Dynamic, so `next build` never opens the database. The demo has no database and no key.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await connection();
  if (process.env.DEMO_MODE !== "1" && !(await loadKeyConfirmed())) redirect("/welcome");
  return (
    <>
      <AppShell>{children}</AppShell>
      <SiteAnalytics />
    </>
  );
}
