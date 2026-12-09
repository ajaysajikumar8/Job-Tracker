import { connection } from "next/server";
import { Suspense } from "react";
import { LearnTree } from "../../../components/learn/learn-tree";
import { PageHeader } from "../../../components/page-header";
import { ErrorState, Loading } from "../../../components/ui/data-states";
import { isDemo } from "../../../demo";
import { localDate } from "../../../jobs/table";
import { loadSyllabusPage } from "./load";

export const metadata = { title: "Learn · Job Application Tracker" };

export default async function LearnPage() {
  await connection();
  return (
    <>
      <PageHeader
        label="Study"
        title="Learn"
        description="Your syllabus as subjects, topics and sub-topics."
      />
      <Suspense fallback={<Loading label="Loading your syllabus" />}>
        <Syllabus />
      </Suspense>
    </>
  );
}

async function Syllabus() {
  let data: Awaited<ReturnType<typeof loadSyllabusPage>>;
  try {
    data = await loadSyllabusPage();
  } catch {
    return <ErrorState>Your syllabus could not be read.</ErrorState>;
  }
  return <LearnTree {...data} readOnly={isDemo()} today={localDate()} />;
}
