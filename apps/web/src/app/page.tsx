import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Landing, landingMetadata } from "../components/landing/landing";
import { SiteAnalytics } from "../components/site-analytics";
import { isDemo } from "../demo";

export const metadata = landingMetadata;

/** The public page of the demo. A local install goes straight to its own dashboard. */
export default async function HomePage() {
  await connection();
  if (!isDemo()) redirect("/dashboard");
  return (
    <>
      <Landing demo />
      <SiteAnalytics />
    </>
  );
}
