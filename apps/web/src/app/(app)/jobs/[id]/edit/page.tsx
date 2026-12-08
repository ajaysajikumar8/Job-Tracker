import { notFound } from "next/navigation";
import { connection } from "next/server";
import { JobForm } from "../../../../../components/jobs/job-form";
import { PageHeader } from "../../../../../components/page-header";
import { Empty, ErrorState } from "../../../../../components/ui/data-states";
import {
  loadJob,
  loadLookups,
  loadOrganizations,
  loadProfile,
} from "../../../../../db/repositories/bound";

export const metadata = { title: "Edit job · Job Application Tracker" };

export default async function EditJobPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const header = (
    <PageHeader
      label="Job"
      title="Edit job"
      description="Changes to dates are recorded on the job page."
    />
  );
  if (process.env.DEMO_MODE === "1") {
    return (
      <>
        {header}
        <Empty title="Not available in the demo">The demo is read-only.</Empty>
      </>
    );
  }

  let data: Awaited<ReturnType<typeof load>>;
  try {
    data = await load(id);
  } catch {
    return (
      <>
        {header}
        <ErrorState>The job could not be read.</ErrorState>
      </>
    );
  }
  const { job } = data;
  if (!job) notFound();
  return (
    <>
      {header}
      <JobForm
        sector={job.sector}
        jobId={job.id}
        initial={{
          values: {
            sector_type: job.sector,
            organization: job.organization,
            title: job.title,
            work_model: job.workModel ?? undefined,
            vacancies: job.vacancies ?? undefined,
            deadline_on: job.deadlineOn ?? undefined,
            deadline_time: job.deadlineTime ?? undefined,
            source_url: job.sourceUrl ?? undefined,
            description_text: job.descriptionText ?? undefined,
            criteria_note: job.criteriaNote ?? undefined,
          },
          criteria: job.criteria,
          criteriaUnreadable: job.criteriaUnreadable,
          breakdown: job.vacancyBreakdown,
        }}
        lookups={data.lookups}
        organizations={data.organizations}
        profile={data.profile}
      />
    </>
  );
}

async function load(id: string) {
  const [job, lookups, organizations, profile] = await Promise.all([
    loadJob(id),
    loadLookups(),
    loadOrganizations(),
    loadProfile(),
  ]);
  return {
    job,
    lookups,
    organizations,
    profile: {
      category: profile?.demographics?.category,
      flags: profile?.demographics?.flags,
    },
  };
}
