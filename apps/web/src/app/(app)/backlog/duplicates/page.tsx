import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { DuplicateGroups } from "../../../../components/backlog/duplicate-groups";
import { PageHeader } from "../../../../components/page-header";
import { Button } from "../../../../components/ui/button";
import { Empty, ErrorState, Loading } from "../../../../components/ui/data-states";
import { loadDuplicateGroups } from "../../../../db/repositories/bound";
import { isDemo } from "../../../../demo";

export const metadata = { title: "Possible duplicates · Job Application Tracker" };

export default async function DuplicatesPage() {
  await connection();
  return (
    <>
      <PageHeader
        label="Backlog"
        title="Possible duplicates"
        description="Waiting items that look like another item, or like a job you already track. Nothing is merged without you."
        action={
          <Button asChild>
            <Link href="/backlog">Back to the Backlog</Link>
          </Button>
        }
      />
      {isDemo() ? (
        <Empty title="Not available in the demo">The demo is read-only.</Empty>
      ) : (
        <Suspense fallback={<Loading label="Looking for duplicates" />}>
          <Groups />
        </Suspense>
      )}
    </>
  );
}

async function Groups() {
  let groups: Awaited<ReturnType<typeof loadDuplicateGroups>>;
  try {
    groups = await loadDuplicateGroups();
  } catch {
    return <ErrorState>The duplicate check could not run.</ErrorState>;
  }
  if (groups.length === 0) {
    return (
      <Empty title="No likely duplicates">
        Nothing waiting looks like another item or a job added in the last 120 days. An item without
        an organisation is not checked.
      </Empty>
    );
  }
  return <DuplicateGroups groups={groups} />;
}
