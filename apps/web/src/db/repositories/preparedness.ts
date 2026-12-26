import { and, eq, isNotNull } from "drizzle-orm";
import { type Preparedness, scoreSyllabus } from "../../syllabus/score";
import { buildForest, type TreeNode } from "../../syllabus/tree";
import { jobPostings, syllabusNodes } from "../schema";
import type { Executor } from "./executor";
import type { SyllabusNode } from "./syllabus";

export type JobPreparedness = {
  /** The node the job is linked to. */
  nodeId: string;
  title: string;
  /** The subject that holds it, which is where `/learn` shows it. */
  subjectId: string;
  /** Null when there are no topics under it. */
  result: Preparedness | null;
};

export type SyllabusChoice = { value: string; label: string };

async function nodeIndex(db: Executor) {
  const index = new Map<string, { node: TreeNode<SyllabusNode>; subjectId: string }>();
  const forest = buildForest(await db.select().from(syllabusNodes));
  const walk = (node: TreeNode<SyllabusNode>, subjectId: string) => {
    index.set(node.row.id, { node, subjectId });
    for (const child of node.children) walk(child, subjectId);
  };
  for (const root of forest) walk(root, root.row.id);
  return { forest, index };
}

type Index = Awaited<ReturnType<typeof nodeIndex>>["index"];

function measure(index: Index, nodeId: string): JobPreparedness | null {
  const found = index.get(nodeId);
  if (!found) return null;
  return {
    nodeId,
    title: found.node.row.title,
    subjectId: found.subjectId,
    result: scoreSyllabus(found.node),
  };
}

/** Every job that has a syllabus, by job id. Counted now, never stored (ADR 0019). */
export async function listPreparedness(db: Executor): Promise<Map<string, JobPreparedness>> {
  const linked = await db
    .select({ jobId: jobPostings.id, nodeId: jobPostings.syllabusRootId })
    .from(jobPostings)
    .where(isNotNull(jobPostings.syllabusRootId));
  const found = new Map<string, JobPreparedness>();
  if (linked.length === 0) return found;
  const { index } = await nodeIndex(db);
  for (const { jobId, nodeId } of linked) {
    const measured = measure(index, nodeId as string);
    if (measured) found.set(jobId, measured);
  }
  return found;
}

/**
 * One job's score and the subjects it can be linked to. A linked node that was since moved under
 * another subject stays in the list, so the picker can show it.
 */
export async function getJobPreparedness(
  db: Executor,
  jobId: string,
): Promise<{ current: JobPreparedness | null; choices: SyllabusChoice[] }> {
  const [job] = await db
    .select({ nodeId: jobPostings.syllabusRootId })
    .from(jobPostings)
    .where(eq(jobPostings.id, jobId));
  const { forest, index } = await nodeIndex(db);
  const current = job?.nodeId ? measure(index, job.nodeId) : null;
  const choices = forest.map((root) => ({ value: root.row.id, label: root.row.title }));
  if (current && current.nodeId !== current.subjectId) {
    choices.push({ value: current.nodeId, label: current.title });
  }
  return { current, choices };
}

/** Links a government job to a subject, or unlinks it with null. False when either is not there. */
export async function setJobSyllabus(
  db: Executor,
  jobId: string,
  subjectId: string | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (subjectId !== null) {
      const [node] = await tx
        .select({ parentId: syllabusNodes.parentId })
        .from(syllabusNodes)
        .where(eq(syllabusNodes.id, subjectId));
      if (!node || node.parentId !== null) return false;
    }
    const updated = await tx
      .update(jobPostings)
      .set({ syllabusRootId: subjectId })
      .where(and(eq(jobPostings.id, jobId), eq(jobPostings.sectorType, "GOVERNMENT")))
      .returning({ id: jobPostings.id });
    return updated.length === 1;
  });
}
