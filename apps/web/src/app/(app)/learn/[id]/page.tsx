import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LearnTree } from "../../../../components/learn/learn-tree";
import { ErrorState, Loading } from "../../../../components/ui/data-states";
import { isDemo } from "../../../../demo";
import { localDate } from "../../../../jobs/table";
import { loadSyllabusPage } from "../load";

export const metadata = { title: "Subject · Job Application Tracker" };

export default async function SubjectPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  return (
    <Suspense fallback={<Loading label="Loading the subject" />}>
      <Subject id={id} />
    </Suspense>
  );
}

async function Subject({ id }: { id: string }) {
  let data: Awaited<ReturnType<typeof loadSyllabusPage>>;
  try {
    data = await loadSyllabusPage();
  } catch {
    return <ErrorState>Your syllabus could not be read.</ErrorState>;
  }
  // A subject that was deleted, or an id that was never one, goes back to the list.
  if (!data.rows.some((row) => row.id === id && row.parentId === null)) redirect("/learn");
  return <LearnTree {...data} readOnly={isDemo()} today={localDate()} subjectId={id} />;
}
