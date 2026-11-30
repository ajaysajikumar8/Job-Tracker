"use client";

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
}: ChipPickerProps) {
  const labelFor = (key: string) => options.find((o) => o.value === key)?.label ?? key;
  const remaining = options.filter((o) => !value.includes(o.value));

  return (
    <Field label={label} hint={hint} error={error} className={className}>
      <Combobox
        options={remaining}
        onValueChange={(key) => onChange([...value, key])}
        placeholder={placeholder}
        searchPlaceholder={searchPlaceholder}
        emptyText="Nothing left to add."
      />
      {value.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {value.map((key) => (
            <li
              key={key}
              className="flex items-center gap-1 rounded-sm border border-ink-3 py-0.5 pr-0.5 pl-2 text-small"
            >
              {labelFor(key)}
              <button
                type="button"
                aria-label={`Remove ${labelFor(key)}`}
                onClick={() => onChange(value.filter((v) => v !== key))}
                className="transition-ui grid size-8 cursor-pointer place-items-center rounded-sm hover:bg-surface-2"
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}
