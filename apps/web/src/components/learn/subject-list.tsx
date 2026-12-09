"use client";

import Link from "next/link";
import { branchLine, type Node, NodeMenu, ProgressBar } from "./node-parts";

type Props = {
  subjects: Node[];
  today: string;
  readOnly: boolean;
  busy: string | undefined;
  onEdit: (node: Node, opener: HTMLElement) => void;
  onDelete: (node: Node, opener: HTMLElement) => void;
  onShift: (node: Node, direction: "up" | "down") => void;
};

/** One row per subject; the row opens the subject's own page. */
export function SubjectList({ subjects, today, readOnly, busy, ...actions }: Props) {
  return (
    <ul className="flex flex-col rounded-sm border border-ink bg-surface">
      {subjects.map((subject, index) => {
        const { id, title } = subject.row;
        const line = branchLine(subject, today);
        return (
          <li
            key={id}
            className="transition-ui relative flex items-center gap-3 border-b border-line px-4 py-4 last:border-b-0 hover:bg-surface-2"
          >
            <div className="min-w-0 flex-1">
              <Link
                href={`/learn/${id}`}
                className="font-display text-brand font-semibold tracking-[-0.02em] no-underline after:absolute after:inset-0"
              >
                {title}
              </Link>
              <p className="mt-1 font-mono text-small text-ink-3">{line.text}</p>
              <ProgressBar percent={line.percent} className="mt-2 w-48 max-w-full" />
            </div>
            {!readOnly && (
              <div className="relative">
                <NodeMenu
                  node={subject}
                  index={index}
                  count={subjects.length}
                  working={busy === id}
                  {...actions}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
