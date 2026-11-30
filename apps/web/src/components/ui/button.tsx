"use client";

import { Slot } from "radix-ui";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../cn";
import { SpinnerIcon } from "../icons";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "accent" | "danger";
  /** A request is in flight: disables the button and shows progress. */
  loading?: boolean;
  /** Render the child (a link) with button styling. */
  asChild?: boolean;
};

const variants = {
  default: "border-ink bg-surface text-ink hover:bg-surface-2",
  accent: "border-on-accent bg-accent text-on-accent hover:bg-accent-hover",
  danger: "border-bad bg-surface text-bad hover:bg-bad-bg",
};

export function Button({
  variant = "default",
  loading = false,
  asChild = false,
  className,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(
    "transition-ui inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-sm border px-4 text-body font-semibold no-underline",
    "disabled:cursor-not-allowed disabled:opacity-50",
    variants[variant],
    className,
  );
  if (asChild) {
    return (
      <Slot.Root className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <SpinnerIcon />}
      {children}
    </button>
  );
}
