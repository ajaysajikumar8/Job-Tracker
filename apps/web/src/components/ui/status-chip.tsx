import type { ReactNode } from "react";
import { cn } from "../cn";

export type Tone = "ok" | "warn" | "bad" | "neutral";

const tones: Record<Tone, { chip: string; dot: string }> = {
  ok: { chip: "bg-ok-bg text-ok", dot: "bg-ok" },
  warn: { chip: "bg-warn-bg text-warn", dot: "bg-warn" },
  bad: { chip: "bg-bad-bg text-bad", dot: "bg-bad" },
  neutral: { chip: "border border-ink-3 text-ink-2", dot: "bg-ink-3" },
};

/** A status is always a dot and a text label, never colour alone (docs/DESIGN.md). */
export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-chip px-2 py-0.5 text-caption font-semibold",
        tones[tone].chip,
      )}
    >
      <span aria-hidden="true" className={cn("size-2 rounded-full", tones[tone].dot)} />
      {children}
    </span>
  );
}

const NOT_CHECKED = { tone: "neutral", label: "Not checked" } as const;
const ELIGIBILITY: Record<string, { tone: Tone; label: string }> = {
  eligible: { tone: "ok", label: "Eligible" },
  needs_info: { tone: "warn", label: "Needs info" },
  ineligible: { tone: "bad", label: "Ineligible" },
  not_evaluated: { tone: "neutral", label: "Not checked" },
};

export function EligibilityChip({ status }: { status: string }) {
  const { tone, label } = ELIGIBILITY[status] ?? NOT_CHECKED;
  return <Chip tone={tone}>{label}</Chip>;
}

const STAGES: Record<string, string> = {
  BACKLOG: "Backlog",
  DISCOVERED: "Discovered",
  APPLIED: "Applied",
  ASSESSMENT: "Assessment",
  INTERVIEW: "Interview",
  OFFER: "Offer",
  REJECTED: "Rejected",
};

/** Lifecycle stages are neutral outlined mono chips; only Rejected uses the bad colour. */
export function StageChip({ stage }: { stage: string }) {
  return (
    <span
      className={cn(
        "inline-block rounded-sm border px-2 py-0.5 font-mono text-label tracking-widest uppercase",
        stage === "REJECTED" ? "border-bad bg-bad-bg text-bad" : "border-ink-3 text-ink-2",
      )}
    >
      {STAGES[stage] ?? stage}
    </span>
  );
}
