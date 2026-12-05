"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  type DuplicateActionResult,
  keepBothAction,
  rejectItemsAction,
  updateTrackedJobAction,
} from "../../app/(app)/backlog/actions";
import type { DuplicateGroup, DuplicateMember, TrackedChange } from "../../db/repositories/backlog";
import { hostOf, safeHref } from "../../jobs/intake";
import { cn } from "../cn";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { Chip } from "../ui/status-chip";
import { useToast } from "../ui/toast";

type Pair = DuplicateGroup["pairs"][number];

/** An action that cannot be undone, waiting for the user to confirm it. */
type Pending =
  | { kind: "reject"; member: DuplicateMember; number: number }
  | { kind: "update"; pair: Pair; item: number; job: number };

const FIELDS: Record<TrackedChange["field"], string> = {
  deadline_on: "Last date",
  deadline_time: "Closing time",
  vacancies: "Posts",
};

const ROWS: {
  label: string;
  value: (member: DuplicateMember) => string | number | null;
  mono?: boolean;
}[] = [
  { label: "Organisation", value: (m) => m.organization },
  { label: "Title", value: (m) => m.title },
  { label: "Last date", value: (m) => m.deadlineOn, mono: true },
  { label: "Closing time", value: (m) => m.deadlineTime, mono: true },
  { label: "Posts", value: (m) => m.vacancies, mono: true },
];

const nameOf = (member: DuplicateMember) => member.title ?? member.organization ?? "this item";

type Props = {
  groups: DuplicateGroup[];
  /** The public demo: nothing can be changed. */
  readOnly: boolean;
};

export function DuplicateGroups({ groups, readOnly }: Props) {
  const router = useRouter();
  const toast = useToast();
  /** The button whose request is in flight. */
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string>();
  const returnFocus = useReturnFocus();

  function ask(next: Pending, opener: HTMLElement) {
    returnFocus.remember(opener);
    setPending(next);
  }

  async function run(key: string, done: string, action: () => Promise<DuplicateActionResult>) {
    setBusy(key);
    setError(undefined);
    try {
      const result = await action();
      if (result.ok) toast({ title: done });
      else setError(result.error);
    } catch {
      setError("That could not be done. Check the list and try again.");
    } finally {
      router.refresh();
      setBusy(null);
      setPending(null);
    }
  }

  function confirm() {
    if (pending?.kind === "reject") {
      run("confirm", "Item rejected", async () => {
        const result = await rejectItemsAction([pending.member.id]);
        return result.ok ? { ok: true } : result;
      });
    } else if (pending?.kind === "update") {
      const { a, b, triggerKey } = pending.pair;
      run("confirm", "Tracked job updated", () =>
        updateTrackedJobAction({ itemId: a, jobId: b, triggerKey }),
      );
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <p aria-live="polite" className="font-mono text-small text-ink-2">
        {groups.length === 1 ? "1 group" : `${groups.length} groups`} to decide
      </p>
      {error && (
        <p role="alert" className="text-body font-semibold text-bad">
          {error}
        </p>
      )}

      {groups.map((group, index) => {
        const key = group.members[0]?.id ?? String(index);
        const numberOf = (id: string) => group.members.findIndex((m) => m.id === id) + 1;
        const keepLabel =
          group.members.length > 2 ? `Keep all ${group.members.length}` : "Keep both";
        return (
          <section key={key} aria-labelledby={`group-${key}`} className="flex flex-col gap-3">
            <h2
              id={`group-${key}`}
              className="font-display text-title font-bold tracking-[-0.03em]"
            >
              Group {index + 1}
              <span className="sr-only">: {nameOf(group.members[0] as DuplicateMember)}</span>
            </h2>
            <Comparison
              members={group.members}
              actions={(member, number) =>
                member.kind === "backlog" ? (
                  <div className="flex flex-wrap gap-2">
                    {!readOnly && (
                      <Button asChild>
                        <Link href={`/backlog/${member.id}`}>
                          Review<span className="sr-only"> item {number}</span>
                        </Link>
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      disabled={readOnly || busy !== null}
                      onClick={(event) =>
                        ask({ kind: "reject", member, number }, event.currentTarget)
                      }
                    >
                      Reject<span className="sr-only"> item {number}</span>
                    </Button>
                  </div>
                ) : (
                  <Button asChild>
                    <Link href={`/jobs/${member.id}`}>
                      Open job<span className="sr-only"> {number}</span>
                    </Link>
                  </Button>
                )
              }
            />
            <ul className="flex flex-col gap-2">
              {group.pairs.map((pair) => {
                const [item, other] = [numberOf(pair.a), numberOf(pair.b)];
                return (
                  <li key={`${pair.a}:${pair.b}`} className="flex flex-wrap items-center gap-3">
                    <Chip tone={pair.level === "likely" ? "warn" : "neutral"}>
                      {pair.level === "likely" ? "Likely" : "Possible"}
                    </Chip>
                    <span className="text-body tabular-nums">
                      {item} and {other}: {pair.reason}
                    </span>
                    {pair.update.length > 0 && (
                      <Button
                        disabled={readOnly || busy !== null}
                        onClick={(event) =>
                          ask({ kind: "update", pair, item, job: other }, event.currentTarget)
                        }
                      >
                        Update job {other} from item {item}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            <Button
              className="self-start"
              loading={busy === key}
              disabled={readOnly || busy !== null}
              onClick={() =>
                run(key, "Kept. They will not be flagged again unless one changes.", () =>
                  keepBothAction(
                    group.pairs.map(({ subject, triggerKey }) => ({ subject, triggerKey })),
                  ),
                )
              }
            >
              {keepLabel}
              <span className="sr-only"> in group {index + 1}</span>
            </Button>
          </section>
        );
      })}

      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        {pending && (
          <DialogContent
            onCloseAutoFocus={returnFocus.onCloseAutoFocus}
            title={
              pending.kind === "reject"
                ? `Reject item ${pending.number}?`
                : `Update job ${pending.job} from item ${pending.item}?`
            }
            description={
              pending.kind === "reject"
                ? `“${nameOf(pending.member)}” leaves the Backlog and its details are dropped. This cannot be undone. A scraper will not suggest it again; clipping the page again brings it back.`
                : "These values are copied to the tracked job and recorded in its history. The Backlog item is then removed."
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy !== null}>Cancel</Button>
                </DialogClose>
                <Button
                  variant={pending.kind === "reject" ? "danger" : "accent"}
                  loading={busy === "confirm"}
                  onClick={confirm}
                >
                  {pending.kind === "reject" ? "Reject" : "Update the job"}
                </Button>
              </>
            }
          >
            {pending.kind === "update" && (
              <ul className="flex flex-col gap-1 text-body">
                {pending.pair.update.map((change) => (
                  <li key={change.field}>
                    <span className="font-semibold">{FIELDS[change.field]}:</span>{" "}
                    <span className="font-mono tabular-nums">
                      {change.from ?? "none"} → {change.to ?? "none"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

/** One column for each row of a group, with the fields that are not all alike named as such. */
function Comparison({
  members,
  actions,
}: {
  members: DuplicateMember[];
  actions: (member: DuplicateMember, number: number) => ReactNode;
}) {
  const cell = "px-3 py-3 text-left align-top";
  const body = cn(cell, "border-b border-line");
  const label = cn(body, "font-mono text-label tracking-widest text-ink-3 uppercase");
  return (
    <div className="relative overflow-x-auto rounded-sm border border-ink bg-surface">
      <table className="w-full table-fixed border-collapse text-table">
        <caption className="sr-only">Rows that look like the same opening, side by side</caption>
        <colgroup>
          <col className="w-40" />
          {members.map((member) => (
            <col key={member.id} className="w-64" />
          ))}
        </colgroup>
        <thead>
          <tr>
            <td className="border-b border-ink" />
            {members.map((member, i) => (
              <th
                key={member.id}
                scope="col"
                className={cn(cell, "border-b border-ink font-semibold")}
              >
                <span className="font-mono tabular-nums">{i + 1}</span> ·{" "}
                {member.kind === "backlog" ? "Waiting in the Backlog" : "Tracked job"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => {
            const values = members.map(row.value);
            if (values.every((value) => value === null)) return null;
            const differs = new Set(values).size > 1;
            return (
              <tr key={row.label} className={cn(differs && "bg-surface-2")}>
                <th scope="row" className={label}>
                  {row.label}
                  {differs && <span className="block font-semibold text-warn">Differs</span>}
                </th>
                {members.map((member, i) => (
                  <td
                    key={member.id}
                    className={cn(body, "break-words", row.mono && "font-mono tabular-nums")}
                  >
                    {values[i] ?? "—"}
                  </td>
                ))}
              </tr>
            );
          })}
          <tr>
            <th scope="row" className={label}>
              Source
            </th>
            {members.map((member) => {
              const href = member.sourceUrl ? safeHref(member.sourceUrl) : undefined;
              return (
                <td key={member.id} className={cn(body, "break-all")}>
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2"
                    >
                      {hostOf(member.sourceUrl as string)}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    "Entered by hand"
                  )}
                </td>
              );
            })}
          </tr>
          <tr>
            <td />
            {members.map((member, i) => (
              <td key={member.id} className={cell}>
                {actions(member, i + 1)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
