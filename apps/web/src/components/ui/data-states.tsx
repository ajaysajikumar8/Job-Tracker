"use client";

import type { ReactNode } from "react";
import { Button } from "./button";

/** Skeleton for any data view. Every list screen uses this, not its own spinner. */
export function Loading({ label = "Loading", rows = 5 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-label={label} role="status" className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="h-10 animate-pulse-bar rounded-sm bg-surface-2"
        />
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

type EmptyProps = {
  title: string;
  /** What this view is for, in one sentence. */
  children: ReactNode;
  /** The single next action, usually an accent `Button`. */
  action?: ReactNode;
};

export function Empty({ title, children, action }: EmptyProps) {
  return (
    <div className="dots flex flex-col items-start gap-3 rounded-sm border border-dashed border-ink-3 p-8">
      <h2 className="font-display text-title font-bold tracking-[-0.03em]">{title}</h2>
      <p className="max-w-prose text-body text-ink-2">{children}</p>
      {action}
    </div>
  );
}

type ErrorStateProps = {
  title?: string;
  /** What failed, in plain words. */
  children: ReactNode;
  onRetry?: () => void;
  /** What the failure did not touch. Empty where that cannot be known. */
  note?: string;
};

export function ErrorState({
  title = "Something went wrong",
  children,
  onRetry,
  note = "Your data is safe on disk.",
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-sm border border-bad bg-bad-bg p-6 text-bad"
    >
      <h2 className="font-display text-title font-bold tracking-[-0.03em]">{title}</h2>
      <p className="max-w-prose text-body">
        {children} {note}
      </p>
      {onRetry && (
        <Button variant="danger" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
