import { connection } from "next/server";
import { PageHeader } from "../../../components/page-header";
import { ErrorState } from "../../../components/ui/data-states";
import { WriteControls } from "../../../components/write-controls";
import {
  loadLookups,
  loadProfile,
  loadResumeInfo,
  loadResumeSkills,
  loadSkillSuggestions,
} from "../../../db/repositories/bound";
import { isDemo } from "../../../demo";
import { FocusSkills } from "./focus-skills";
import { ProfilePanel } from "./profile-panel";
import { ResumeSection } from "./resume-section";

export const metadata = { title: "Profile · Job Application Tracker" };

export default async function ProfilePage() {
  await connection();
  const header = (
    <PageHeader
      label="You"
      title="Profile"
      description="What eligibility checks and fit scoring work from."
    />
  );
  let data: Awaited<ReturnType<typeof load>>;
  try {
    data = await load();
  } catch {
    return (
      <>
        {header}
        <ErrorState>The profile could not be read.</ErrorState>
      </>
    );
  }
  return (
    <>
      {header}
      <WriteControls>
        <ProfilePanel {...data} />
        <FocusSkills skills={data.profile?.focusSkills ?? []} />
      </WriteControls>
      {!isDemo() && (
        <ResumeSection resume={data.resume ?? null} text={data.profile?.resumeCorpusText ?? null} />
      )}
    </>
  );
}

async function load() {
  const [profile, lookups, suggestions, resume, resumeSkills] = await Promise.all([
    loadProfile(),
    loadLookups(),
    loadSkillSuggestions(),
    loadResumeInfo(),
    loadResumeSkills(),
  ]);
  return { profile: profile ?? null, lookups, suggestions, resume, resumeSkills };
}
