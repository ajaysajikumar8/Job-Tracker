"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  removeSyllabusNode,
  storeRevision,
  storeSyllabusEdit,
  storeSyllabusMove,
  storeSyllabusNode,
  storeSyllabusShift,
  storeTemplateFork,
  storeTick,
  storeUndoRevision,
} from "../../../db/repositories/bound";
import { syllabusNodeInputSchema } from "../../../db/validation";
import { loadTemplates } from "../../../syllabus/templates";
import { assertWritable } from "../../../write-guard";

const idSchema = z.string().min(1).max(64);
const gone = "This topic no longer exists. Reload the page.";
const reasons = {
  not_found: gone,
  too_deep: "The tree cannot go any deeper than this.",
  into_itself: "A topic cannot be moved into itself or one of its own topics.",
} as const;

const refresh = () => {
  revalidatePath("/learn", "layout");
};

export type NodeResult = { ok: true; id: string } | { ok: false; error: string };
export type PlainResult = { ok: true } | { ok: false; error: string };

/** `parentId` is null for a new subject. The input is checked again here: the form's check is a convenience. */
export async function addNodeAction(parentId: string | null, input: unknown): Promise<NodeResult> {
  assertWritable();
  const parent = z.union([idSchema, z.null()]).safeParse(parentId);
  const data = syllabusNodeInputSchema.safeParse(input);
  if (!parent.success) return { ok: false, error: gone };
  if (!data.success)
    return { ok: false, error: data.error.issues[0]?.message ?? "Check the name." };
  const result = await storeSyllabusNode(parent.data, data.data);
  if (!result.ok) return { ok: false, error: reasons[result.reason] };
  refresh();
  return { ok: true, id: result.id };
}

export async function saveNodeAction(id: string, input: unknown): Promise<PlainResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  const data = syllabusNodeInputSchema.safeParse(input);
  if (!nodeId.success) return { ok: false, error: gone };
  if (!data.success)
    return { ok: false, error: data.error.issues[0]?.message ?? "Check the name." };
  if (!(await storeSyllabusEdit(nodeId.data, data.data))) return { ok: false, error: gone };
  refresh();
  return { ok: true };
}

export async function shiftNodeAction(id: string, direction: unknown): Promise<PlainResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  const way = z.enum(["up", "down"]).safeParse(direction);
  if (!nodeId.success || !way.success) return { ok: false, error: gone };
  if (!(await storeSyllabusShift(nodeId.data, way.data)).ok) return { ok: false, error: gone };
  refresh();
  return { ok: true };
}

/** `newParentId` is null to make the topic a subject of its own. */
export async function moveNodeAction(id: string, newParentId: string | null): Promise<PlainResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  const parent = z.union([idSchema, z.null()]).safeParse(newParentId);
  if (!nodeId.success || !parent.success) return { ok: false, error: gone };
  const result = await storeSyllabusMove(nodeId.data, parent.data);
  if (!result.ok) return { ok: false, error: reasons[result.reason] };
  refresh();
  return { ok: true };
}

export async function deleteNodeAction(id: string): Promise<PlainResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  if (!nodeId.success || !(await removeSyllabusNode(nodeId.data))) {
    return { ok: false, error: gone };
  }
  refresh();
  return { ok: true };
}

/** Ticks or unticks a topic. */
export async function setDoneAction(id: string, done: unknown): Promise<PlainResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  const value = z.boolean().safeParse(done);
  if (!nodeId.success || !value.success) return { ok: false, error: gone };
  const result = await storeTick(nodeId.data, value.data);
  if (!result.ok) {
    return {
      ok: false,
      error:
        result.reason === "not_a_leaf" ? "Only a topic with nothing under it can be ticked." : gone,
    };
  }
  refresh();
  return { ok: true };
}

export type ReviseActionResult =
  | { ok: true; revised: number; skipped: number }
  | { ok: false; error: string };

/** Revises a topic, or every ticked topic below a subject or topic. */
export async function reviseAction(id: string): Promise<ReviseActionResult> {
  assertWritable();
  const nodeId = idSchema.safeParse(id);
  if (!nodeId.success) return { ok: false, error: gone };
  const result = await storeRevision(nodeId.data);
  if (!result.ok) return { ok: false, error: gone };
  refresh();
  revalidatePath("/dashboard");
  return result;
}

export type UndoActionResult =
  | { ok: true; restored: number; skipped: number }
  | { ok: false; error: string };

/** Undoes the latest revision. */
export async function undoRevisionAction(): Promise<UndoActionResult> {
  assertWritable();
  const result = await storeUndoRevision();
  if (!result.ok) return { ok: false, error: "There is nothing to undo." };
  refresh();
  revalidatePath("/dashboard");
  return result;
}

/** Copies a shipped template into the learner's tree as a new subject. */
export async function forkTemplateAction(key: unknown): Promise<NodeResult> {
  assertWritable();
  const parsed = idSchema.safeParse(key);
  const template = parsed.success ? loadTemplates().find((t) => t.key === parsed.data) : undefined;
  if (!template) return { ok: false, error: "That template no longer exists. Reload the page." };
  const { id } = await storeTemplateFork(template);
  refresh();
  return { ok: true, id };
}
