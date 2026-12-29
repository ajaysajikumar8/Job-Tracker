import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { isDemo } from "../../demo";

export const metadata: Metadata = {
  title: "My applications · Job Application Tracker",
  description: "Track job applications in your browser. Saved on your device, with no account.",
  manifest: "/app.webmanifest",
  icons: { icon: "/icon.svg", apple: "/app-icons/192.png" },
};
export const viewport: Viewport = { themeColor: "#15171B" };

/** The browser edition (ADR 0021): only on the hosted site, and it never touches a database. */
export default async function LocalLayout({ children }: { children: ReactNode }) {
  await connection();
  if (!isDemo()) notFound();
  return children;
}
