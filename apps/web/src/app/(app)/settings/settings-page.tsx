import { connection } from "next/server";
import { type ReactNode, Suspense } from "react";
import { PageHeader } from "../../../components/page-header";
import { Empty, Loading } from "../../../components/ui/data-states";
import { isDemo } from "../../../demo";

type Props = {
  title: string;
  description: string;
  /** Why this page has nothing to show in the read-only demo. */
  demoNote: string;
  /** Loads its own data; it is not rendered in the demo, so it reads nothing there. */
  children: ReactNode;
};

/** The frame of every settings page: header, then the body behind a loading state. */
export async function SettingsPage({ title, description, demoNote, children }: Props) {
  await connection();
  return (
    <>
      <PageHeader label="Settings" title={title} description={description} />
      {isDemo() ? (
        <Empty title="Not available in the demo">{demoNote}</Empty>
      ) : (
        <Suspense fallback={<Loading label={`Loading ${title}`} rows={3} />}>{children}</Suspense>
      )}
    </>
  );
}
