import { formatDate, nextDay, parseDate } from "../eligibility/dates";
import { buildForest, type TreeNode, type TreeRow } from "./tree";

// The revision schedule (ADR 0017): pure date and grouping rules. Nothing here reads a clock or a
// database; the caller passes today's local date as YYYY-MM-DD.

/** Days until the next revision: after the first learning, then after each revision, then every 21. */
export const REVISION_LADDER_DAYS = [1, 3, 7, 21] as const;

/** `date` plus `days` calendar days, by plain-date arithmetic so no timezone can move it. */
export function addDays(date: string, days: number): string {
  let day = parseDate(date);
  for (let i = 0; i < days; i++) day = nextDay(day);
  return formatDate(day);
}

/** When a topic that has been revised `revisionCount` times is next due, counting from `today`. */
export function nextDueOn(today: string, revisionCount: number): string {
  const step = Math.min(Math.max(revisionCount, 0), REVISION_LADDER_DAYS.length - 1);
  return addDays(today, REVISION_LADDER_DAYS[step] as number);
}

export type RevisionRow = TreeRow & { title: string; dueOn: string | null };

export type DueSubject = {
  /** The subject (a root node). */
  rootId: string;
  title: string;
  /** Ticked topics under it that are due today or earlier. */
  due: number;
  /** The latest due date among them: a dismissal holds until this changes. */
  latestDue: string;
};

/** The due dates of the ticked topics at or under `node` that are due on `today` or earlier. */
export function dueLeaves(node: TreeNode<RevisionRow>, today: string): string[] {
  if (node.children.length === 0) {
    const { done, dueOn } = node.row;
    return done && dueOn !== null && dueOn <= today ? [dueOn] : [];
  }
  return node.children.flatMap((child) => dueLeaves(child, today));
}

/** The subjects with topics due for revision on `today`, in tree order. */
export function dueSubjects(rows: readonly RevisionRow[], today: string): DueSubject[] {
  return buildForest(rows).flatMap((root) => {
    const due = dueLeaves(root, today).sort();
    const latestDue = due.at(-1);
    return latestDue === undefined
      ? []
      : [{ rootId: root.row.id, title: root.row.title, due: due.length, latestDue }];
  });
}
