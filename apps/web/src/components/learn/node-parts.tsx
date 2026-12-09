"use client";

import { dueLeaves, type RevisionRow } from "../../syllabus/revision";
import type { TreeNode } from "../../syllabus/tree";
import { MoreIcon } from "../icons";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";

export type LearnRow = RevisionRow & { notes: string | null; revisionCount: number };
export type Node = TreeNode<LearnRow>;

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "4 / 12 done · 33% · 3 due": the numbers come first; the bar only repeats them. */
export function branchLine(node: Node, today: string) {
  const percent = Math.round((node.doneLeaves / node.leaves) * 100);
  const due = dueLeaves(node, today).length;
  return {
    percent,
    text: `${node.doneLeaves} / ${node.leaves} done · ${percent}%${due > 0 ? ` · ${due} due` : ""}`,
  };
}

export function ProgressBar({ percent, className }: { percent: number; className: string }) {
  return (
    <div aria-hidden="true" className={`h-1 bg-surface-2 ${className}`}>
      <div className="h-full bg-ink" style={{ width: `${percent}%` }} />
    </div>
  );
}

const SOURCE = /^Source:\s*(https?:\/\/\S+)$/;

/** A bare "Source: <url>" note becomes a short link instead of a long raw address. */
export function Notes({ text }: { text: string }) {
  const url = SOURCE.exec(text.trim())?.[1];
  if (!url) return <p className="mt-0.5 text-small whitespace-pre-wrap text-ink-2">{text}</p>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-0.5 inline-block text-small font-semibold underline"
    >
      Official syllabus ↗
    </a>
  );
}

type NodeMenuProps = {
  node: Node;
  /** Position among its siblings, to disable moves that cannot happen. */
  index: number;
  count: number;
  working: boolean;
  /** Left out where adding a topic makes no sense (the subject list). */
  onAdd?: (node: Node, opener: HTMLElement) => void;
  onEdit: (node: Node, opener: HTMLElement) => void;
  onDelete: (node: Node, opener: HTMLElement) => void;
  onShift: (node: Node, direction: "up" | "down") => void;
};

export function NodeMenu({
  node,
  index,
  count,
  working,
  onAdd,
  onEdit,
  onDelete,
  onShift,
}: NodeMenuProps) {
  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label={`Actions for ${node.row.title}`}
          className="transition-ui grid size-8 cursor-pointer place-items-center rounded-sm border border-transparent text-ink-2 hover:border-ink hover:text-ink data-[state=open]:border-ink data-[state=open]:text-ink"
        >
          <MoreIcon />
        </button>
      }
    >
      {onAdd && <MenuItem onSelect={(opener) => onAdd(node, opener)}>Add a topic</MenuItem>}
      <MenuItem onSelect={(opener) => onEdit(node, opener)}>Edit</MenuItem>
      <MenuItem disabled={index === 0 || working} onSelect={() => onShift(node, "up")}>
        Move up
      </MenuItem>
      <MenuItem disabled={index === count - 1 || working} onSelect={() => onShift(node, "down")}>
        Move down
      </MenuItem>
      <MenuSeparator />
      <MenuItem danger onSelect={(opener) => onDelete(node, opener)}>
        Delete
      </MenuItem>
    </Menu>
  );
}
