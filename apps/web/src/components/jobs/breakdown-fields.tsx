"use client";

import type { Lookups } from "../../db/repositories/lookups";
import {
  type BreakdownDraft,
  breakdownFromDraft,
  breakdownSummary,
  categoryRank,
  checkBreakdown,
  isAdditive,
} from "../../jobs/vacancies";
import { FormSection } from "../form-section";
import { Field, Input } from "../ui/field";

type Props = {
  value: BreakdownDraft;
  onChange: (next: BreakdownDraft) => void;
  categories: Lookups["categories"];
  /** The job's total vacancies, when one is typed. */
  total: number | undefined;
  /** Messages by category key. */
  errors: Record<string, string>;
};

/** Seats per category, copied from the notification. The sum is shown against the total, never fixed. */
export function BreakdownFields({ value, onChange, categories, total, errors }: Props) {
  const offered = categories
    .filter((category) => !category.deprecated || category.key in value)
    .sort((a, b) => categoryRank(a.key) - categoryRank(b.key));
  const summary = breakdownSummary(
    checkBreakdown(total, breakdownFromDraft(value).breakdown),
    total,
  );

  const box = (category: Lookups["categories"][number]) => (
    <Field key={category.key} label={category.label} error={errors[category.key]} className="w-40">
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        className="font-mono"
        value={value[category.key] ?? ""}
        onChange={(event) => onChange({ ...value, [category.key]: event.target.value })}
      />
    </Field>
  );

  return (
    <FormSection
      title="Vacancies by category"
      hint="Optional. Copy the rows from the notification."
    >
      <div className="flex flex-wrap gap-4">
        {offered.filter((category) => isAdditive(category.key)).map(box)}
      </div>
      <p role="status" className="font-mono text-small text-ink-2">
        {summary}
      </p>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-caption text-ink-3">
          These seats sit inside the rows above, so they are not added to the sum.
        </legend>
        <div className="flex flex-wrap gap-4 pt-2">
          {offered.filter((category) => !isAdditive(category.key)).map(box)}
        </div>
      </fieldset>
    </FormSection>
  );
}
