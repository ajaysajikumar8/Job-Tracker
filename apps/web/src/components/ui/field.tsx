"use client";

import { type ComponentProps, createContext, type ReactNode, useContext, useId } from "react";
import { cn } from "../cn";

type FieldContext = { id: string; describedBy?: string; invalid: boolean };

const FieldCtx = createContext<FieldContext | null>(null);

/** Props every control inside a `Field` needs: id, description and error wiring. */
export function useFieldProps() {
  const field = useContext(FieldCtx);
  return {
    id: field?.id,
    "aria-describedby": field?.describedBy,
    "aria-invalid": field?.invalid || undefined,
  };
}

export const controlClass =
  "transition-ui min-h-11 w-full rounded-sm border border-ink-3 bg-surface px-3 text-table text-ink placeholder:text-ink-3 aria-[invalid=true]:border-2 aria-[invalid=true]:border-bad disabled:cursor-not-allowed disabled:opacity-50";

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
};

/** A visible label, optional hint, and an error announced to screen readers. */
export function Field({ label, hint, error, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <FieldCtx.Provider value={{ id, describedBy, invalid: Boolean(error) }}>
      <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
        <label htmlFor={id} className="text-table font-semibold">
          {label}
        </label>
        {children}
        {hint && (
          <p id={hintId} className="text-caption text-ink-3">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-caption font-semibold text-bad">
            {error}
          </p>
        )}
      </div>
    </FieldCtx.Provider>
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  const field = useFieldProps();
  return <input className={cn(controlClass, className)} {...field} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  const field = useFieldProps();
  return (
    <textarea className={cn(controlClass, "min-h-28 py-2", className)} {...field} {...props} />
  );
}
