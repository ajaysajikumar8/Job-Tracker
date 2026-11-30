import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadJobs } from "../../db/repositories/bound";
import { localDate } from "../../jobs/table";
import { PageHeader } from "../page-header";
import { Button } from "../ui/button";
import { Empty, ErrorState, Loading } from "../ui/data-states";
import { JobsTable } from "./jobs-table";

type Props = {
  sector: "GOVERNMENT" | "PRIVATE";
  label: string;
  title: string;
  description: string;
  emptyTitle: string;
  emptyText: string;
};

/** The Government and Private pages: a header, then the applications table with its states. */
export async function SectorPage({
  sector,
  label,
  title,
  description,
  emptyTitle,
  emptyText,
}: Props) {
  await connection();
  const addHref = `/jobs/new?sector=${sector}`;
  const add = (
    <Button asChild variant="accent">
      <Link href={addHref}>Add a job</Link>
    </Button>
  );
  return (
    <>
      <PageHeader label={label} title={title} description={description} action={add} />
      <Suspense fallback={<Loading label="Loading jobs" />}>
        <Rows sector={sector} emptyTitle={emptyTitle} emptyText={emptyText} addHref={addHref} />
      </Suspense>
    </>
  );
}

async function Rows({
  sector,
  emptyTitle,
  emptyText,
  addHref,
}: Pick<Props, "sector" | "emptyTitle" | "emptyText"> & { addHref: string }) {
  if (process.env.DEMO_MODE === "1") {
    return <Empty title="Not available yet">The demo has no jobs to show.</Empty>;
  }
  let jobs: Awaited<ReturnType<typeof loadJobs>>;
  try {
    jobs = await loadJobs(sector);
  } catch {
    return <ErrorState>The jobs could not be read.</ErrorState>;
  }
  if (jobs.length === 0) {
    return (
      <Empty
        title={emptyTitle}
        action={
          <Button asChild variant="accent">
            <Link href={addHref}>Add a job</Link>
          </Button>
        }
      >
        {emptyText}
      </Empty>
    );
  }
  return <JobsTable sector={sector} rows={jobs} today={localDate()} />;
}
