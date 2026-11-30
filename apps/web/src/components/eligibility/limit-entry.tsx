"use client";

import { Field, Input } from "../ui/field";
import { type Option, Select } from "../ui/select";

type LimitEntryProps = {
  label: string;
  modes: Option[];
  mode: string;
  value: string;
  onChange: (next: { mode: string; value: string }) => void;
  error?: string;
  /** What the entry is stored as, shown once it is valid. */
  preview?: string;
};

const isDateMode = (mode: string) => mode.startsWith("born_");

/** One age limit: how the notification words it, and the number or birth date it gives. */
export function LimitEntry({
  label,
  modes,
  mode,
  value,
  onChange,
  error,
  preview,
}: LimitEntryProps) {
  const date = isDateMode(mode);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-start gap-3">
        <Field label={label} className="w-60">
          <Select
            options={modes}
            value={mode}
            onValueChange={(next) =>
              onChange({ mode: next, value: isDateMode(next) === date ? value : "" })
            }
          />
        </Field>
        <Field label={date ? "Birth date" : "Years"} error={error} className="w-44">
          <Input
            type={date ? "date" : "number"}
            inputMode={date ? undefined : "numeric"}
            min={date ? undefined : 0}
            step={date ? undefined : 1}
            className="font-mono"
            value={value}
            onChange={(event) => onChange({ mode, value: event.target.value })}
          />
        </Field>
      </div>
      {preview && <p className="font-mono text-small text-ink-2">{preview}</p>}
    </div>
  );
}
