"use client";

import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import {
  deleteNodeAction,
  reviseAction,
  setDoneAction,
  shiftNodeAction,
  undoRevisionAction,
} from "../../app/(app)/learn/actions";
import type { TemplateSummary } from "../../syllabus/templates";
import { buildForest, pathOptions, subtreeIds } from "../../syllabus/tree";
import { cn } from "../cn";
import { ChevronIcon } from "../icons";
import { Button } from "../ui/button";
import { Empty } from "../ui/data-states";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { Menu, MenuItem } from "../ui/menu";
import { useToast } from "../ui/toast";
import { NodeDialog, type NodeTarget } from "./node-dialog";
import {
  branchLine,
  type LearnRow,
  type Node,
  NodeMenu,
  Notes,
  ProgressBar,
  plural,
} from "./node-parts";
import { SubjectList } from "./subject-list";
import { TemplateDialog } from "./template-dialog";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `2026-12-07` as "7 Dec". */
const shortDate = (date: string) =>
  `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

const actionClass =
  "transition-ui min-h-8 cursor-pointer rounded-sm border border-transparent px-2 text-small font-semibold text-ink-2 hover:border-ink hover:text-ink disabled:cursor-not-allowed disabled:opacity-40";

type Props = {
  rows: LearnRow[];
  readOnly: boolean;
  templates: TemplateSummary[];
  /** Today's local date, from the server, so the page and the browser agree on what is due. */
  today: string;
  /** The latest revision that can still be undone. */
  undoable: { topics: number } | undefined;
  /** Set on a subject's own page; without it, the list of subjects. */
  subjectId?: string;
};

export function LearnTree({ rows, readOnly, templates, today, undoable, subjectId }: Props) {
  const toast = useToast();
  const forest = useMemo(() => buildForest(rows), [rows]);
  const subject = subjectId ? forest.find((root) => root.row.id === subjectId) : undefined;
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(subject?.children.map((child) => child.row.id)),
  );
  const [target, setTarget] = useState<NodeTarget | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState<{ node: Node; topics: number } | null>(null);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const returnFocus = useReturnFocus();

  const show = (id: string | null) => {
    if (id !== null) setOpen((current) => new Set(current).add(id));
  };
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  function openAdd(parent: Node | null, opener: HTMLElement) {
    returnFocus.remember(opener);
    setTarget({
      mode: "add",
      parentId: parent?.row.id ?? null,
      parentTitle: parent?.row.title ?? null,
    });
  }
  function openTemplates(opener: HTMLElement) {
    returnFocus.remember(opener);
    setChoosing(true);
  }
  function openEdit(node: Node, opener: HTMLElement) {
    returnFocus.remember(opener);
    const outside = new Set(subtreeIds(rows, node.row.id));
    setTarget({
      mode: "edit",
      id: node.row.id,
      title: node.row.title,
      notes: node.row.notes,
      parentId: node.row.parentId,
      parents: pathOptions(forest, outside),
    });
  }
  function openDelete(node: Node, opener: HTMLElement) {
    returnFocus.remember(opener);
    setDeleting({ node, topics: subtreeIds(rows, node.row.id).length - 1 });
  }

  /** Runs one change with the row marked busy; a failure is shown above the tree. */
  async function run(id: string, change: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(id);
    setError(undefined);
    const result = await change();
    setBusy(undefined);
    if (!result.ok) setError(result.error);
    return result.ok;
  }

  const shift = (node: Node, direction: "up" | "down") =>
    run(node.row.id, () => shiftNodeAction(node.row.id, direction));
  const tick = (node: Node, done: boolean) =>
    run(node.row.id, () => setDoneAction(node.row.id, done));

  async function revise(node: Node) {
    setBusy(node.row.id);
    setError(undefined);
    const result = await reviseAction(node.row.id);
    setBusy(undefined);
    if (!result.ok) return setError(result.error);
    if (result.revised === 0) {
      return toast({ title: "Nothing to revise", description: "Tick a topic first." });
    }
    toast({
      title: `Revised ${plural(result.revised, "topic", "topics")}`,
      description:
        result.skipped > 0
          ? `${plural(result.skipped, "topic", "topics")} not ticked, skipped.`
          : undefined,
    });
  }

  async function undo() {
    setBusy("undo");
    setError(undefined);
    const result = await undoRevisionAction();
    setBusy(undefined);
    if (!result.ok) return setError(result.error);
    toast({
      title: `Undone: ${plural(result.restored, "topic", "topics")} restored`,
      description:
        result.skipped > 0
          ? `${plural(result.skipped, "topic", "topics")} changed since and left alone.`
          : undefined,
    });
  }

  async function remove() {
    if (!deleting) return;
    setBusy(deleting.node.row.id);
    setError(undefined);
    const result = await deleteNodeAction(deleting.node.row.id);
    setBusy(undefined);
    if (!result.ok) return setError(result.error);
    toast({ title: `${deleting.node.row.title} deleted` });
    setDeleting(null);
  }

  const templateDialog = (
    <TemplateDialog
      open={choosing}
      templates={templates}
      onClose={() => setChoosing(false)}
      onReturnFocus={returnFocus.onCloseAutoFocus}
    />
  );

  if (subjectId && !subject) return null;

  const nodeDialog = (
    <NodeDialog
      target={target}
      onClose={() => setTarget(null)}
      onSaved={show}
      onReturnFocus={returnFocus.onCloseAutoFocus}
    />
  );

  if (forest.length === 0) {
    return (
      <>
        <Empty
          title="No syllabus yet"
          action={
            readOnly ? undefined : (
              <div className="flex flex-wrap gap-3">
                <Button variant="accent" onClick={(event) => openTemplates(event.currentTarget)}>
                  Start from a template
                </Button>
                <Button onClick={(event) => openAdd(null, event.currentTarget)}>
                  Add a subject
                </Button>
              </div>
            )
          }
        >
          Lay out what you are studying as subjects, topics and sub-topics. Tick topics off as you
          learn them, and mark when you revise them.
        </Empty>
        {nodeDialog}
        {templateDialog}
      </>
    );
  }

  const status = (
    <>
      {!readOnly && undoable && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line bg-surface px-4 py-2"
        >
          <p className="text-table text-ink-2">
            Last revision: {plural(undoable.topics, "topic", "topics")}.
          </p>
          <Button loading={busy === "undo"} disabled={busy !== undefined} onClick={undo}>
            Undo last revision
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-body font-semibold text-bad">
          {error}
        </p>
      )}
    </>
  );

  const actions = { onEdit: openEdit, onDelete: openDelete, onShift: shift };

  return (
    <div className="flex flex-col gap-4">
      {subject ? (
        <SubjectView
          subject={subject}
          index={forest.indexOf(subject)}
          count={forest.length}
          today={today}
          readOnly={readOnly}
          busy={busy}
          open={open}
          status={status}
          onToggle={toggle}
          onAdd={openAdd}
          onTick={tick}
          onRevise={revise}
          {...actions}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-label tracking-widest text-ink-3 uppercase">
              {plural(forest.length, "subject", "subjects")} ·{" "}
              {plural(rows.length, "node", "nodes")}
            </p>
            {!readOnly && (
              <Menu
                trigger={
                  <Button variant="accent">
                    Add a subject
                    <ChevronIcon />
                  </Button>
                }
              >
                <MenuItem onSelect={(opener) => openAdd(null, opener)}>Blank subject</MenuItem>
                <MenuItem onSelect={openTemplates}>From a template…</MenuItem>
              </Menu>
            )}
          </div>
          {status}
          <SubjectList
            subjects={forest}
            today={today}
            readOnly={readOnly}
            busy={busy}
            {...actions}
          />
        </>
      )}

      {nodeDialog}
      {templateDialog}
      <Dialog open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}>
        {deleting && (
          <DialogContent
            title={`Delete ${deleting.node.row.title}?`}
            description={`${
              deleting.topics > 0
                ? `It and the ${plural(deleting.topics, "topic", "topics")} under it will be deleted.`
                : "It will be deleted."
            } This cannot be undone, except by restoring a backup.`}
            onCloseAutoFocus={returnFocus.onCloseAutoFocus}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy !== undefined}>Cancel</Button>
                </DialogClose>
                <Button variant="danger" loading={busy !== undefined} onClick={remove}>
                  Delete
                </Button>
              </>
            }
          >
            {error && (
              <p role="alert" className="text-body font-semibold text-bad">
                {error}
              </p>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

type BranchProps = {
  nodes: Node[];
  today: string;
  open: Set<string>;
  readOnly: boolean;
  busy: string | undefined;
  onToggle: (id: string) => void;
  onAdd: (parent: Node, opener: HTMLElement) => void;
  onEdit: (node: Node, opener: HTMLElement) => void;
  onDelete: (node: Node, opener: HTMLElement) => void;
  onShift: (node: Node, direction: "up" | "down") => void;
  onTick: (node: Node, done: boolean) => void;
  onRevise: (node: Node) => void;
};

/** "revised 2× · due 12 Dec", with "due" turning into "due today" or "overdue" as the day comes. */
function leafLine(row: LearnRow, today: string) {
  if (!row.done || row.dueOn === null) return undefined;
  const when =
    row.dueOn < today
      ? `overdue since ${shortDate(row.dueOn)}`
      : row.dueOn === today
        ? "due today"
        : `due ${shortDate(row.dueOn)}`;
  return `revised ${row.revisionCount}× · ${when}`;
}

function Branch({ nodes, ...rest }: BranchProps) {
  const { today, open, readOnly, busy, onToggle, onAdd, onEdit, onDelete, onShift } = rest;
  const { onTick, onRevise } = rest;
  return (
    <ul className="flex flex-col">
      {nodes.map((node, index) => {
        const { id, title, notes } = node.row;
        const expanded = open.has(id);
        const branch = node.children.length > 0;
        const working = busy === id;
        const line = branch ? branchLine(node, today) : undefined;
        const meta = branch ? line?.text : leafLine(node.row, today);
        return (
          <li key={id} className="border-b border-line last:border-b-0">
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1 py-2">
              {branch ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`children-${id}`}
                  aria-label={`${expanded ? "Collapse" : "Expand"} ${title}`}
                  onClick={() => onToggle(id)}
                  className="transition-ui grid size-8 shrink-0 cursor-pointer place-items-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                >
                  <span className={cn("transition-ui", expanded && "rotate-180")}>
                    <ChevronIcon />
                  </span>
                </button>
              ) : (
                <span className="grid size-8 shrink-0 place-items-center">
                  <input
                    type="checkbox"
                    aria-label={`Mark ${title} done`}
                    checked={node.row.done}
                    disabled={readOnly || working}
                    onChange={(event) => onTick(node, event.target.checked)}
                    className="size-5 cursor-pointer accent-ink disabled:cursor-not-allowed"
                  />
                </span>
              )}
              <div className="min-w-48 flex-1">
                <p className="text-body font-semibold">{title}</p>
                {meta && <p className="mt-0.5 font-mono text-small text-ink-3">{meta}</p>}
                {line && <ProgressBar percent={line.percent} className="mt-1 w-40 max-w-full" />}
                {notes && <Notes text={notes} />}
              </div>
              {!readOnly && (
                <div className="flex flex-wrap items-center gap-0.5">
                  {(branch ? node.doneLeaves > 0 : node.row.done) && (
                    <button
                      type="button"
                      className={actionClass}
                      aria-label={branch ? `Revise all under ${title}` : `Mark ${title} revised`}
                      disabled={working}
                      onClick={() => onRevise(node)}
                    >
                      {branch ? "Revise all" : "Revised"}
                    </button>
                  )}
                  <NodeMenu
                    node={node}
                    index={index}
                    count={nodes.length}
                    working={working}
                    onAdd={onAdd}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onShift={onShift}
                  />
                </div>
              )}
            </div>
            {branch && expanded && (
              <div id={`children-${id}`} className="mb-1 ml-4 border-l border-line pl-3">
                <Branch nodes={node.children} {...rest} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type SubjectViewProps = Omit<BranchProps, "nodes"> & {
  subject: Node;
  index: number;
  count: number;
  /** The undo banner and error line. */
  status: ReactNode;
};

/** A subject's own page: its figures and actions, then its topics. */
function SubjectView({ subject, index, count, status, ...rest }: SubjectViewProps) {
  const { today, readOnly, busy, onAdd, onEdit, onDelete, onShift, onRevise } = rest;
  const { title, notes } = subject.row;
  const line = branchLine(subject, today);
  const topics = subject.children.length > 0;
  return (
    <>
      <Link href="/learn" className="w-fit text-small font-semibold underline">
        ← All subjects
      </Link>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-label tracking-widest text-ink-3 uppercase">Subject</p>
          <h1 className="mt-1.5 font-display text-display font-extrabold tracking-[-0.03em]">
            {title}
          </h1>
          {topics && (
            <>
              <p className="mt-2 font-mono text-small text-ink-3">{line.text}</p>
              <ProgressBar percent={line.percent} className="mt-2 w-64 max-w-full" />
            </>
          )}
          {notes && <Notes text={notes} />}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            {subject.doneLeaves > 0 && topics && (
              <Button disabled={busy !== undefined} onClick={() => onRevise(subject)}>
                Revise all
              </Button>
            )}
            <Button variant="accent" onClick={(event) => onAdd(subject, event.currentTarget)}>
              Add a topic
            </Button>
            <NodeMenu
              node={subject}
              index={index}
              count={count}
              working={busy === subject.row.id}
              onEdit={onEdit}
              onDelete={onDelete}
              onShift={onShift}
            />
          </div>
        )}
      </header>
      {status}
      {topics ? (
        <div className="rounded-sm border border-ink bg-surface p-2">
          <Branch nodes={subject.children} {...rest} />
        </div>
      ) : (
        <Empty title="No topics yet">Add the first topic to start laying this subject out.</Empty>
      )}
    </>
  );
}
