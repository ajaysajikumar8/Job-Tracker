import { loadSyllabus, loadUndoableRevision } from "../../../db/repositories/bound";
import { loadTemplates, summarise } from "../../../syllabus/templates";

/** What both Learn pages show: every node (the tree is built in the browser), templates, undo. */
export async function loadSyllabusPage() {
  const templates = loadTemplates().map(summarise);
  const [nodes, undoable] = await Promise.all([loadSyllabus(), loadUndoableRevision()]);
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
  return { rows, templates, undoable };
}
