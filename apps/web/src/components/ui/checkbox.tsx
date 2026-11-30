"use client";

import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "../cn";

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { children: ReactNode };

/** A native checkbox with its label: the whole row is the click target (44px high). */
export function Checkbox({ children, className, ...props }: CheckboxProps) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer items-center gap-3 text-body", className)}>
      <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-ink" {...props} />
      {children}
    </label>
  );
}
