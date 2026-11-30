import { notFound } from "next/navigation";
import { connection } from "next/server";
import { JobForm } from "../../../../components/jobs/job-form";
import { PageHeader } from "../../../../components/page-header";
import { Empty, ErrorState } from "../../../../components/ui/data-states";
import { loadLookups, loadOrganizations, loadProfile } from "../../../../db/repositories/bound";

export const metadata = { title: "Add a job · Job Application Tracker" };

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ sector?: string }>;
}) {
  await connection();
  const { sector } = await searchParams;
  if (sector !== "GOVERNMENT" && sector !== "PRIVATE") notFound();

  const header = (
    <PageHeader
      label={sector === "GOVERNMENT" ? "Government" : "Private / IT"}
      title="Add a job"
      description="It starts at Discovered. You can change everything later."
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
    data = await load();
  } catch {
    return (
      <>
        {header}
        <ErrorState>The form could not be prepared.</ErrorState>
      </>
    );
  }
  return (
    <>
      {header}
      <JobForm sector={sector} {...data} />
    </>
  );
}

async function load() {
  const [lookups, organizations, profile] = await Promise.all([
    loadLookups(),
    loadOrganizations(),
    loadProfile(),
  ]);
  return {
    lookups,
    organizations,
    profile: {
      category: profile?.demographics?.category,
      flags: profile?.demographics?.flags,
    },
  };
}
