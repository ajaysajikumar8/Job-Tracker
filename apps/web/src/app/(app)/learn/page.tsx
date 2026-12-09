import { connection } from "next/server";
import { Suspense } from "react";
import { LearnTree } from "../../../components/learn/learn-tree";
import { PageHeader } from "../../../components/page-header";
import { ErrorState, Loading } from "../../../components/ui/data-states";
import { loadSyllabus, loadUndoableRevision } from "../../../db/repositories/bound";
import { isDemo } from "../../../demo";
import { localDate } from "../../../jobs/table";
import { loadTemplates, summarise } from "../../../syllabus/templates";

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
  let nodes: Awaited<ReturnType<typeof loadSyllabus>>;
  let undoable: Awaited<ReturnType<typeof loadUndoableRevision>>;
  let templates: ReturnType<typeof summarise>[];
  try {
    templates = loadTemplates().map(summarise);
    [nodes, undoable] = await Promise.all([loadSyllabus(), loadUndoableRevision()]);
  } catch {
    return <ErrorState>Your syllabus could not be read.</ErrorState>;
  }
  const rows = nodes.map(
    ({ id, parentId, position, title, notes, done, revisionCount, dueOn }) => ({
      id,
      parentId,
      position,
      title,
      notes,
      done,
      revisionCount,
      dueOn,
    }),
  );
  return (
    <LearnTree
      rows={rows}
      readOnly={isDemo()}
      templates={templates}
      today={localDate()}
      undoable={undoable}
    />
  );
}
