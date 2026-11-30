"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "../../../components/ui/button";
import type { ResumeSkillStatus } from "../../../db/repositories/skills";
import { dismissResumeSkillsAction, retryResumeSkillsAction } from "./actions";

type Props = {
  status: ResumeSkillStatus | null;
  /** The skills already in the form, so a chip disappears the moment it is added. */
  have?: readonly string[];
  /** Present in the form: chips can be added. Absent in the read-only summary, which offers `onReview`. */
  onAdd?: (skills: string[]) => void;
  onReview?: () => void;
};

const POLL_MS = 2000;

const label = "font-mono text-label tracking-widest text-ink-3 uppercase";

/** Skills the AI found in the resume, to confirm one by one. Nothing here changes the profile by itself. */
export function ResumeSkills({ status, have = [], onAdd, onReview }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const waiting = status?.task === "waiting";

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, router]);

  if (!status) return null;

  if (status.task === "waiting") {
    return (
      <p role="status" className="text-small text-ink-3">
        Reading skills from your resume…{" "}
        {status.reason && <span className="font-mono">({status.reason})</span>}
      </p>
    );
  }
  if (status.task === "failed") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-small text-bad">
        <span>Could not read skills from your resume. {status.reason}</span>
        <Button loading={pending} onClick={() => start(() => retryResumeSkillsAction())}>
          Try again
        </Button>
      </div>
    );
  }

  const owned = new Set(have.map((s) => s.toLowerCase()));
  const open = status.suggestions.filter((s) => !owned.has(s.toLowerCase()));
  if (open.length === 0) return null;

  if (!onAdd) {
    return (
      <p className="flex flex-wrap items-center gap-3 text-small">
        <span>
          <span className="font-mono">{open.length}</span> skill{open.length === 1 ? "" : "s"} found
          in your resume.
        </span>
        <Button onClick={onReview}>Review</Button>
      </p>
    );
  }
  return (
    <div className="mt-2 border border-dashed border-ink-3 p-3">
      <div className={label}>Found in your resume{status.model ? ` · ${status.model}` : ""}</div>
      <p className="mt-1 text-small text-ink-3">
        Check these: a small model can get things wrong. Nothing is added until you click.
      </p>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {open.map((skill) => (
          <li key={skill}>
            <button
              type="button"
              onClick={() => onAdd([skill])}
              className="transition-ui min-h-8 cursor-pointer rounded-sm border border-ink-3 px-2 text-small hover:bg-surface-2"
            >
              <span aria-hidden="true">+ </span>
              {skill}
              <span className="sr-only">: add to my skills</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => onAdd(open)}>Add all</Button>
        <Button loading={pending} onClick={() => start(() => dismissResumeSkillsAction())}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}
