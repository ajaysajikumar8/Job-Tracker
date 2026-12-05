"use client";

import type { ReactNode } from "react";
import { CloseIcon } from "../icons";
import { Combobox } from "./combobox";
import { Field } from "./field";
import type { Option } from "./select";

type ChipPickerProps = {
  label: string;
  /** Every option, chosen ones included, so a chip can show its label. */
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  hint?: string;
  error?: string;
  className?: string;
  emptyText?: string;
  /** Typed text that matches no option can be added as it is. */
  allowCreate?: boolean;
  /** Shown under the chips, inside the field. */
  children?: ReactNode;
};

/** Several picks from a searchable list, shown as removable chips. */
export function ChipPicker({
  label,
  options,
  value,
  onChange,
  placeholder = "Add…",
  searchPlaceholder = "Search…",
  hint,
  error,
  className,
  emptyText = "Nothing left to add.",
  allowCreate,
  children,
}: ChipPickerProps) {
  const labelFor = (key: string) => options.find((o) => o.value === key)?.label ?? key;
  const has = (key: string) => value.some((v) => v.toLowerCase() === key.toLowerCase());
  const remaining = options.filter((o) => !has(o.value));
  const add = (key: string) => {
    const trimmed = key.trim();
    if (trimmed && !has(trimmed)) onChange([...value, trimmed]);
  };

  return (
    <Field label={label} hint={hint} error={error} className={className}>
      <Combobox
        options={remaining}
        onValueChange={add}
        onCreate={allowCreate ? add : undefined}
        placeholder={placeholder}
        searchPlaceholder={searchPlaceholder}
        emptyText={emptyText}
      />
      <RemovableChips
        values={value}
        labelFor={labelFor}
        onRemove={(key) => onChange(value.filter((v) => v !== key))}
      />
      {children}
    </Field>
  );
}

type RemovableChipsProps = {
  values: string[];
  labelFor?: (value: string) => string;
  onRemove: (value: string) => void;
  disabled?: boolean;
};

export function RemovableChips({
  values,
  labelFor = (value) => value,
  onRemove,
  disabled,
}: RemovableChipsProps) {
  if (values.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5">
      {values.map((value) => (
        <li
          key={value}
          className="flex items-center gap-1 rounded-sm border border-ink-3 py-0.5 pr-0.5 pl-2 text-small"
        >
          {labelFor(value)}
          <button
            type="button"
            aria-label={`Remove ${labelFor(value)}`}
            disabled={disabled}
            onClick={() => onRemove(value)}
            className="transition-ui grid size-8 cursor-pointer place-items-center rounded-sm hover:bg-surface-2 disabled:cursor-wait"
          >
            <CloseIcon />
          </button>
        </li>
      ))}
    </ul>
  );
}
