import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { JobForm } from "../../../../components/jobs/job-form";
import { PageHeader } from "../../../../components/page-header";
import { Button } from "../../../../components/ui/button";
import { Empty, ErrorState } from "../../../../components/ui/data-states";
import {
  loadBacklogItem,
  loadLookups,
  loadOrganizations,
  loadProfile,
} from "../../../../db/repositories/bound";
import { hostOf, safeHref } from "../../../../jobs/intake";
export const metadata = { title: "Review a Backlog item · Job Application Tracker" };

export default async function ReviewItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sector?: string }>;
}) {
  await connection();
  const [{ id }, { sector: chosen }] = await Promise.all([params, searchParams]);
  const header = (
    <PageHeader
      label="Backlog"
      title="Review before accepting"
      description="Fix anything the source got wrong. Saving adds the job to your tracker at Discovered."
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
        <ErrorState>The item could not be read.</ErrorState>
      </>
    );
  }
  const { item } = data;
  if (!item) notFound();

  const sector =
    item.candidate.sector_type ??
    (chosen === "GOVERNMENT" || chosen === "PRIVATE" ? chosen : undefined);
  const href = safeHref(item.sourceUrl);
  const source = href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold underline underline-offset-2"
    >
      {hostOf(item.sourceUrl)} (opens in a new tab)
    </a>
  ) : (
    <span className="font-mono">{item.sourceUrl}</span>
  );

  if (!sector) {
    return (
      <>
        {header}
        <p className="mb-4 max-w-prose text-body text-ink-2">
          The source did not say whether this is a government or a private job. Choose one. Found on{" "}
          {source}.
        </p>
        <div className="flex gap-3">
          <Button asChild>
            <Link href={`/backlog/${id}?sector=GOVERNMENT`}>Government</Link>
          </Button>
          <Button asChild>
            <Link href={`/backlog/${id}?sector=PRIVATE`}>Private / IT</Link>
          </Button>
        </div>
      </>
    );
  }
  const { candidate } = item;
  return (
    <>
      {header}
      <p className="mb-6 text-body text-ink-2">
        Found on {source}. The job is saved with this address.
      </p>
      <p className="mb-6 max-w-prose text-body text-ink-2">
        The source often gives only part of the description. Open the job page, copy its full
        description and skills, and paste them into Description below, so the job&apos;s skills can
        be found.
      </p>
      <JobForm
        sector={sector}
        backlogItemId={item.id}
        initial={{
          values: {
            sector_type: sector,
            organization: candidate.organization ?? "",
            title: candidate.title ?? "",
            work_model: candidate.work_model,
            vacancies: candidate.vacancies,
            deadline_on: candidate.deadline_on,
            deadline_time: candidate.deadline_time,
            source_url: item.sourceUrl,
            description_text: candidate.description_text,
          },
          criteria: null,
          criteriaUnreadable: false,
        }}
        lookups={data.lookups}
        organizations={data.organizations}
        profile={data.profile}
      />
    </>
  );
}

async function load(id: string) {
  const [item, lookups, organizations, profile] = await Promise.all([
    loadBacklogItem(id),
    loadLookups(),
    loadOrganizations(),
    loadProfile(),
  ]);
  return {
    item,
    lookups,
    organizations,
    profile: {
      category: profile?.demographics?.category,
      flags: profile?.demographics?.flags,
    },
  };
}
