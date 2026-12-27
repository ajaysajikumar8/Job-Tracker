import { connection } from "next/server";
import { Landing, landingMetadata } from "../../components/landing/landing";
import { isDemo } from "../../demo";

// Same content as `/` in the demo, so it shares that page's canonical address.
export const metadata = { ...landingMetadata, title: "About · Job Application Tracker" };

export default async function AboutPage() {
  await connection();
  return <Landing demo={isDemo()} />;
}
