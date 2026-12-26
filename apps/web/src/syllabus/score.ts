import type { TreeNode, TreeRow } from "./tree";

// The Preparedness Score (ADR 0019): how much of a syllabus is ticked, and how well it is revised.

/** Revisions after which a topic counts as fully revised. */
export const FULL_REVISIONS = 3;
const WEAKEST = 5;

type ScoreRow = TreeRow & { title: string; revisionCount: number; dueOn: string | null };

export type WeakTopic = { id: string; path: string; done: boolean; revisions: number };

export type Preparedness = {
  topics: number;
  done: number;
  /** Whole percents. */
  coverage: number;
  confidence: number;
  score: number;
  weakest: WeakTopic[];
};

/** Null when there are no topics under `node`: there is nothing to measure, which is not 0%. */
export function scoreSyllabus<T extends ScoreRow>(node: TreeNode<T>): Preparedness | null {
  if (node.children.length === 0) return null;
  const topics: { row: T; path: string }[] = [];
  const walk = (nodes: TreeNode<T>[], above: string[]) => {
    for (const child of nodes) {
      const here = [...above, child.row.title];
      if (child.children.length === 0) topics.push({ row: child.row, path: here.join(" › ") });
      else walk(child.children, here);
    }
  };
  walk(node.children, []);

  const revisions = ({ row }: { row: T }) =>
    row.done ? Math.min(row.revisionCount, FULL_REVISIONS) : 0;
  const done = topics.filter(({ row }) => row.done).length;
  const coverage = done / topics.length;
  const confidence =
    topics.reduce((sum, topic) => sum + revisions(topic), 0) / (topics.length * FULL_REVISIONS);

  // The sort is stable, so topics that tie stay in syllabus order.
  const weakest = topics
    .filter((topic) => revisions(topic) < FULL_REVISIONS)
    .sort(
      (a, b) =>
        Number(a.row.done) - Number(b.row.done) ||
        revisions(a) - revisions(b) ||
        (a.row.done ? (a.row.dueOn ?? "").localeCompare(b.row.dueOn ?? "") : 0),
    )
    .slice(0, WEAKEST)
    .map(({ row, path }) => ({ id: row.id, path, done: row.done, revisions: row.revisionCount }));

  const percent = (ratio: number) => Math.round(ratio * 100);
  return {
    topics: topics.length,
    done,
    coverage: percent(coverage),
    confidence: percent(confidence),
    score: percent((coverage + confidence) / 2),
    weakest,
  };
}
