// The syllabus tree as pure functions over flat rows (ADR 0016). No database and no I/O: the
// repository reads rows, these functions decide, and the repository writes the result. Parent
// figures are derived here and never stored.

/** The deepest a node may sit: a root is depth 1. */
export const MAX_DEPTH = 8;

export type TreeRow = {
  id: string;
  parentId: string | null;
  position: number;
  /** Used only while the node has no children (ADR 0016). */
  done: boolean;
};

export type TreeNode<T extends TreeRow> = {
  row: T;
  children: TreeNode<T>[];
  /** Leaves at or under this node (a leaf counts itself). */
  leaves: number;
  /** Leaves at or under this node that are done. */
  doneLeaves: number;
};

const byPosition = (a: TreeRow, b: TreeRow) => a.position - b.position || a.id.localeCompare(b.id);

function childrenOf<T extends TreeRow>(rows: readonly T[]) {
  const children = new Map<string | null, T[]>();
  for (const row of rows) {
    const siblings = children.get(row.parentId);
    if (siblings) siblings.push(row);
    else children.set(row.parentId, [row]);
  }
  for (const siblings of children.values()) siblings.sort(byPosition);
  return children;
}

/**
 * The forest of roots with their derived figures. A row that cannot be reached from a root (its
 * parent is missing, or it sits in a cycle) is left out rather than failing the page, and so is
 * anything deeper than `MAX_DEPTH`.
 */
export function buildForest<T extends TreeRow>(rows: readonly T[]): TreeNode<T>[] {
  const children = childrenOf(rows);
  const build = (row: T, depth: number): TreeNode<T> => {
    const kids = depth < MAX_DEPTH ? (children.get(row.id) ?? []) : [];
    const nodes = kids.map((kid) => build(kid, depth + 1));
    return nodes.length === 0
      ? { row, children: nodes, leaves: 1, doneLeaves: row.done ? 1 : 0 }
      : {
          row,
          children: nodes,
          leaves: nodes.reduce((sum, node) => sum + node.leaves, 0),
          doneLeaves: nodes.reduce((sum, node) => sum + node.doneLeaves, 0),
        };
  };
  return (children.get(null) ?? []).map((root) => build(root, 1));
}

/** The id and every id below it, parents first. Empty when the id is not in `rows`. */
export function subtreeIds(rows: readonly TreeRow[], id: string): string[] {
  const children = childrenOf(rows);
  if (!rows.some((row) => row.id === id)) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const stack = [id];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    found.push(next);
    for (const kid of [...(children.get(next) ?? [])].reverse()) stack.push(kid.id);
  }
  return found;
}

/** How many levels the node and everything below it span: a leaf is 1. */
function height(children: Map<string | null, TreeRow[]>, id: string, seen: Set<string>): number {
  if (seen.has(id)) return 0;
  seen.add(id);
  const below = (children.get(id) ?? []).map((kid) => height(children, kid.id, seen));
  return 1 + Math.max(0, ...below);
}

function depthOf(byId: Map<string, TreeRow>, parentId: string | null): number {
  let depth = 0;
  const seen = new Set<string>();
  for (let at = parentId; at !== null; at = byId.get(at)?.parentId ?? null) {
    if (seen.has(at)) return Number.POSITIVE_INFINITY;
    seen.add(at);
    depth++;
  }
  return depth;
}

export type MoveCheck =
  | { ok: true }
  | { ok: false; reason: "not_found" | "into_itself" | "too_deep" };

/** Whether `id` (with its subtree) may become a child of `newParentId`, or a root when null. */
export function checkMove(
  rows: readonly TreeRow[],
  id: string,
  newParentId: string | null,
): MoveCheck {
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (!byId.has(id) || (newParentId !== null && !byId.has(newParentId))) {
    return { ok: false, reason: "not_found" };
  }
  if (newParentId !== null && subtreeIds(rows, id).includes(newParentId)) {
    return { ok: false, reason: "into_itself" };
  }
  const span = height(childrenOf(rows), id, new Set());
  return depthOf(byId, newParentId) + span > MAX_DEPTH
    ? { ok: false, reason: "too_deep" }
    : { ok: true };
}

/** Whether a new child fits under `parentId`, or as a root when null. */
export function canAddChild(rows: readonly TreeRow[], parentId: string | null): boolean {
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (parentId !== null && !byId.has(parentId)) return false;
  return depthOf(byId, parentId) + 1 <= MAX_DEPTH;
}

/** The position for a new last child of `parentId`. */
export function nextPosition(rows: readonly TreeRow[], parentId: string | null): number {
  const siblings = rows.filter((row) => row.parentId === parentId);
  return siblings.length === 0 ? 0 : Math.max(...siblings.map((row) => row.position)) + 1;
}

/**
 * The position updates that move `id` one place up or down among its siblings, renumbering them
 * 0..n-1, and returns only the rows whose position changes. Empty when the node is already at that
 * end or is not found.
 */
export function shift(
  rows: readonly TreeRow[],
  id: string,
  direction: "up" | "down",
): { id: string; position: number }[] {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) return [];
  const siblings = rows.filter((candidate) => candidate.parentId === row.parentId).sort(byPosition);
  const at = siblings.findIndex((candidate) => candidate.id === id);
  const to = direction === "up" ? at - 1 : at + 1;
  if (to < 0 || to >= siblings.length) return [];
  const order = siblings.map((sibling) => sibling.id);
  [order[at], order[to]] = [order[to] as string, order[at] as string];
  const current = new Map(siblings.map((sibling) => [sibling.id, sibling.position]));
  return order
    .map((siblingId, position) => ({ id: siblingId, position }))
    .filter((update) => current.get(update.id) !== update.position);
}

/**
 * Every node as a pick-list entry labelled with its path ("Maths › Calculus"), in tree order,
 * leaving out the ids in `exclude` (a node being moved and the subtree under it).
 */
export function pathOptions<T extends TreeRow & { title: string }>(
  forest: readonly TreeNode<T>[],
  exclude: ReadonlySet<string> = new Set(),
): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [];
  const walk = (nodes: readonly TreeNode<T>[], path: string[]) => {
    for (const node of nodes) {
      if (exclude.has(node.row.id)) continue;
      const here = [...path, node.row.title];
      options.push({ value: node.row.id, label: here.join(" › ") });
      walk(node.children, here);
    }
  };
  walk(forest, []);
  return options;
}
