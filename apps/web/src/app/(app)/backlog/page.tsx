import { connection } from "next/server";
import { Suspense } from "react";
import { BacklogTable } from "../../../components/backlog/backlog-table";
import { PageHeader } from "../../../components/page-header";
import { Empty, ErrorState, Loading } from "../../../components/ui/data-states";
import { loadBacklog } from "../../../db/repositories/bound";
import { isDemo } from "../../../demo";

export const metadata = { title: "Backlog · Job Application Tracker" };

export default async function BacklogPage() {
  await connection();
  return (
    <>
      <PageHeader
        label="Intake"
        title="Backlog"
        description="Jobs found by the clipper or a scraper. Nothing reaches your tracker until you accept it."
      />
      <Suspense fallback={<Loading label="Loading the Backlog" />}>
        <Items />
      </Suspense>
    </>
  );
}

async function Items() {
  let rows: Awaited<ReturnType<typeof loadBacklog>>;
  try {
    rows = await loadBacklog();
  } catch {
    return <ErrorState>The Backlog could not be read.</ErrorState>;
  }
  if (rows.length === 0) {
    return (
      <Empty title="The Backlog is empty">
        Jobs you clip from a web page, or that a scraper finds, wait here for your review.
      </Empty>
    );
  }
  return <BacklogTable rows={rows} readOnly={isDemo()} />;
}
