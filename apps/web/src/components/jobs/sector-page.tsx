import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  loadJobs,
  loadPreparedness,
  loadProfile,
  loadThinProfile,
} from "../../db/repositories/bound";
import { isDemo } from "../../demo";
import { localDate, type TableRow } from "../../jobs/table";
import { forYouCell } from "../../jobs/vacancies";
import { PageHeader } from "../page-header";
import { NextSkillPanel } from "../skills/next-skill-panel";
import { Button } from "../ui/button";
import { Empty, ErrorState, Loading } from "../ui/data-states";
import { JobsTable } from "./jobs-table";
import { ThinProfileNotice } from "./thin-profile-notice";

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
  const add = isDemo() ? (
    <Button variant="accent" disabled title="Read-only demo">
      Add a job
    </Button>
  ) : (
    <Button asChild variant="accent">
      <Link href={addHref}>Add a job</Link>
    </Button>
  );
  return (
    <>
      <PageHeader label={label} title={title} description={description} action={add} />
      {sector === "PRIVATE" && <ThinNotice />}
      <Suspense fallback={<Loading label="Loading jobs" />}>
        <Rows sector={sector} emptyTitle={emptyTitle} emptyText={emptyText} addHref={addHref} />
      </Suspense>
      {sector === "PRIVATE" && (
        <div className="mt-10 max-w-2xl">
          <NextSkillPanel />
        </div>
      )}
    </>
  );
}

async function Rows({
  sector,
  emptyTitle,
  emptyText,
  addHref,
}: Pick<Props, "sector" | "emptyTitle" | "emptyText"> & { addHref: string }) {
  let jobs: TableRow[];
  try {
    const government = sector === "GOVERNMENT";
    const [listed, profile, preparedness] = await Promise.all([
      loadJobs(sector),
      government ? loadProfile() : undefined,
      government ? loadPreparedness() : undefined,
    ]);
    const category = profile?.demographics?.category;
    jobs = listed.map(({ vacancyBreakdown, ...job }) => ({
      ...job,
      forYou: forYouCell(vacancyBreakdown, category),
      preparedness: preparedness?.get(job.id)?.result,
    }));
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

/** Hidden when AI is off, the profile has a resume, or the profile cannot be read. */
async function ThinNotice() {
  if (isDemo()) return null;
  try {
    return (await loadThinProfile()) ? (
      <div className="mb-4">
        <ThinProfileNotice />
      </div>
    ) : null;
  } catch {
    return null;
  }
}
