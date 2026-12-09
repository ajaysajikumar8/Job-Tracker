import { eq } from "drizzle-orm";
import type { Template, TemplateNode } from "../../syllabus/templates";
import { canAddChild, checkMove, nextPosition, shift } from "../../syllabus/tree";
import { syllabusNodes } from "../schema";
import type { SyllabusNodeData } from "../validation";
import type { Executor } from "./executor";

export type SyllabusNode = typeof syllabusNodes.$inferSelect;

/** Every node. The tree is built from the flat rows (`syllabus/tree.ts`); a learner has a few hundred. */
export async function listSyllabusNodes(db: Executor): Promise<SyllabusNode[]> {
  return db.select().from(syllabusNodes);
}

export type AddNodeResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" | "too_deep" };

/**
 * Adds a last child under `parentId`, or a new subject when it is null. A leaf that was ticked
 * stops being one once it has a child, so its flag is cleared (ADR 0016).
 */
export async function addSyllabusNode(
  db: Executor,
  parentId: string | null,
  data: SyllabusNodeData,
): Promise<AddNodeResult> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    if (parentId !== null && !rows.some((row) => row.id === parentId)) {
      return { ok: false, reason: "not_found" } as const;
    }
    if (!canAddChild(rows, parentId)) return { ok: false, reason: "too_deep" } as const;
    if (parentId !== null) {
      await tx.update(syllabusNodes).set({ done: false }).where(eq(syllabusNodes.id, parentId));
    }
    const [created] = await tx
      .insert(syllabusNodes)
      .values({ parentId, position: nextPosition(rows, parentId), ...data })
      .returning({ id: syllabusNodes.id });
    return { ok: true, id: (created as { id: string }).id } as const;
  });
}

/** Renames a node and sets its notes. False when it does not exist. */
export async function updateSyllabusNode(
  db: Executor,
  id: string,
  data: SyllabusNodeData,
): Promise<boolean> {
  const updated = await db
    .update(syllabusNodes)
    .set(data)
    .where(eq(syllabusNodes.id, id))
    .returning({ id: syllabusNodes.id });
  return updated.length > 0;
}

export type MoveResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "into_itself" | "too_deep" };

/** Moves a node one place up or down among its siblings. Already at that end is not an error. */
export async function shiftSyllabusNode(
  db: Executor,
  id: string,
  direction: "up" | "down",
): Promise<{ ok: boolean }> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    if (!rows.some((row) => row.id === id)) return { ok: false };
    for (const update of shift(rows, id, direction)) {
      await tx
        .update(syllabusNodes)
        .set({ position: update.position })
        .where(eq(syllabusNodes.id, update.id));
    }
    return { ok: true };
  });
}

/** Moves a node and everything under it to be the last child of `newParentId`, or a subject when null. */
export async function moveSyllabusNode(
  db: Executor,
  id: string,
  newParentId: string | null,
): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    const check = checkMove(rows, id, newParentId);
    if (!check.ok) return check;
    if (newParentId !== null) {
      await tx.update(syllabusNodes).set({ done: false }).where(eq(syllabusNodes.id, newParentId));
    }
    await tx
      .update(syllabusNodes)
      .set({ parentId: newParentId, position: nextPosition(rows, newParentId) })
      .where(eq(syllabusNodes.id, id));
    return { ok: true } as const;
  });
}

/** Deletes the node and its whole subtree (foreign-key cascade). False when it does not exist. */
export async function deleteSyllabusNode(db: Executor, id: string): Promise<boolean> {
  const deleted = await db
    .delete(syllabusNodes)
    .where(eq(syllabusNodes.id, id))
    .returning({ id: syllabusNodes.id });
  return deleted.length > 0;
}

async function insertChildren(tx: Executor, parentId: string, nodes: TemplateNode[]) {
  for (const [position, node] of nodes.entries()) {
    const [created] = await tx
      .insert(syllabusNodes)
      .values({ parentId, position, title: node.title })
      .returning({ id: syllabusNodes.id });
    if (node.children) await insertChildren(tx, (created as { id: string }).id, node.children);
  }
}

/**
 * Copies a template into the tree as a new subject, all or nothing. The root records
 * `<key>@<version>` and the official source; a later copy of the same template is titled
 * "(copy 2)" and so on, counted from the roots that carry the key. The copy is independent of
 * the template from here on.
 */
export async function forkTemplate(
  db: Executor,
  template: Template,
): Promise<{ id: string; title: string }> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    const copies = rows.filter(
      (row) => row.parentId === null && row.templateKey?.startsWith(`${template.key}@`),
    ).length;
    const title = copies === 0 ? template.title : `${template.title} (copy ${copies + 1})`;
    const [root] = await tx
      .insert(syllabusNodes)
      .values({
        parentId: null,
        position: nextPosition(rows, null),
        title,
        notes: `Source: ${template.sourceUrl}`,
        templateKey: `${template.key}@${template.version}`,
      })
      .returning({ id: syllabusNodes.id });
    const id = (root as { id: string }).id;
    await insertChildren(tx, id, template.nodes);
    return { id, title };
  });
}
