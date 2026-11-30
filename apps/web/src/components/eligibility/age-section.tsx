"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Lookups } from "../../db/repositories/lookups";
import type { CriteriaDraft, DraftResult, LimitRowDraft } from "../../eligibility/draft";
import { enableAge, uncoveredOwnKeys } from "../../eligibility/draft";
import { type AsOnBasis, resolveAsOn, shouldOfferAsOnUpdate } from "../../eligibility/entry";
import { labelOf, optionsOf } from "../lookup-options";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { ChipPicker } from "../ui/chip-picker";
import { Combobox } from "../ui/combobox";
import { Field, Input } from "../ui/field";
import { Select } from "../ui/select";
import { LimitEntry } from "./limit-entry";

const BASES = [
  { value: "last_date", label: "Last date of application" },
  { value: "jan_1", label: "1 January of the year" },
  { value: "custom", label: "A specific date" },
];
const MAX_MODES = [
  { value: "not_above", label: "Not above (years)" },
  { value: "below", label: "Below (years)" },
  { value: "years", label: "N years" },
  { value: "born_on_or_after", label: "Born on or after (date)" },
];
const MIN_MODES = [
  { value: "years", label: "At least (years)" },
  { value: "born_on_or_before", label: "Born on or before (date)" },
];
const ANY_CATEGORY = { value: "", label: "Any category" };

/** A date the preset stands for, or "" while its input is missing or invalid. */
function resolve(basis: AsOnBasis, input: { deadline?: string; year?: number; custom?: string }) {
  if (basis === "jan_1" && !(input.year && input.year >= 1900 && input.year <= 2100)) return "";
  try {
    return resolveAsOn(basis, input) ?? "";
  } catch {
    return "";
  }
}

export type AgeSectionProps = {
  draft: CriteriaDraft;
  set: (patch: Partial<CriteriaDraft>) => void;
  onChange: (next: CriteriaDraft) => void;
  result: DraftResult;
  err: (path: string) => string | undefined;
  lookups: Lookups;
  profile: { category?: string; flags?: string[] };
  deadline?: string;
};

export function AgeSection({
  draft,
  set,
  onChange,
  result,
  err,
  lookups,
  profile,
  deadline,
}: AgeSectionProps) {
  const [year, setYear] = useState(draft.asOn.slice(0, 4));
  const [keptFor, setKeptFor] = useState<string>();
  const preview = (path: string, label: string) =>
    result.stored[path] === undefined ? undefined : `→ stored as ${result.stored[path]} ${label}`;

  const reservation = lookups.categories.filter((c) => c.kind === "reservation");
  const statuses = lookups.categories.filter((c) => c.kind === "special");
  const patchRow = (index: number, patch: Partial<LimitRowDraft>) =>
    set({ rows: draft.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) });

  function chooseBasis(basis: AsOnBasis) {
    const custom = draft.asOn;
    const fallbackYear = year || (deadline ?? "").slice(0, 4);
    setYear(fallbackYear);
    set({
      basis,
      asOn: resolve(basis, { deadline, year: Number(fallbackYear), custom }),
    });
  }

  function addRowFor(key: string) {
    const isStatus = statuses.some((s) => s.key === key);
    set({
      rows: [
        ...draft.rows,
        {
          category: isStatus ? "" : key,
          flags: isStatus ? [key] : [],
          limit: { mode: "not_above", value: "" },
        },
      ],
    });
  }

  // A cutoff that follows the deadline starts from it as soon as the deadline is known.
  useEffect(() => {
    if (draft.ageEnabled && draft.basis === "last_date" && draft.asOn === "" && deadline) {
      set({ asOn: deadline });
    }
  }, [draft.ageEnabled, draft.basis, draft.asOn, deadline, set]);

  const basis = draft.basis ?? "custom";
  const askToMove =
    shouldOfferAsOnUpdate(draft.basis, draft.asOn, deadline) && keptFor !== deadline;
  const uncovered = uncoveredOwnKeys(draft, profile);
  const confirmed = result.signature !== "" && draft.confirmedBounds === result.signature;

  return (
    <>
      <Checkbox
        checked={draft.ageEnabled}
        onChange={(event) =>
          event.target.checked ? onChange(enableAge(draft, deadline)) : set({ ageEnabled: false })
        }
      >
        The notification states an age limit
      </Checkbox>
      {draft.ageEnabled && (
        <>
          <div className="flex flex-wrap items-start gap-4">
            <Field label="Age is counted on" className="w-64">
              <Select
                options={BASES}
                value={basis}
                onValueChange={(next) => chooseBasis(next as AsOnBasis)}
              />
            </Field>
            {basis === "jan_1" && (
              <Field label="Year" className="w-32">
                <Input
                  type="number"
                  inputMode="numeric"
                  className="font-mono"
                  value={year}
                  onChange={(event) => {
                    setYear(event.target.value);
                    set({ asOn: resolve("jan_1", { year: Number(event.target.value) }) });
                  }}
                />
              </Field>
            )}
            {basis === "custom" && (
              <Field label="Cutoff date" className="w-48">
                <Input
                  type="date"
                  className="font-mono"
                  value={draft.asOn}
                  onChange={(event) => set({ asOn: event.target.value })}
                />
              </Field>
            )}
          </div>
          <p className="font-mono text-small text-ink-2">
            Counted on {draft.asOn || "no date yet"}
            {basis === "last_date" &&
              !deadline &&
              " (set the job's last date of application first)"}
          </p>
          {err("age.asOn") && (
            <p role="alert" className="text-caption font-semibold text-bad">
              {err("age.asOn")}
            </p>
          )}

          {askToMove && (
            <div
              role="status"
              className="flex flex-col items-start gap-3 rounded-sm border border-warn bg-warn-bg p-4 text-warn"
            >
              <p className="text-body">
                The last date of application is now <span className="font-mono">{deadline}</span>,
                but ages are counted on <span className="font-mono">{draft.asOn}</span>. Move the
                cutoff date too?
              </p>
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => set({ asOn: deadline as string })}>
                  Move cutoff to {deadline}
                </Button>
                <Button onClick={() => setKeptFor(deadline)}>Keep {draft.asOn}</Button>
              </div>
            </div>
          )}

          <LimitEntry
            label="General limit"
            modes={MAX_MODES}
            mode={draft.general.mode}
            value={draft.general.value}
            onChange={(next) => set({ general: next as CriteriaDraft["general"] })}
            error={err("age.general")}
            preview={preview("age.general", "years, inclusive")}
          />
          <LimitEntry
            label="Minimum age (optional)"
            modes={MIN_MODES}
            mode={draft.min.mode}
            value={draft.min.value}
            onChange={(next) => set({ min: next as CriteriaDraft["min"] })}
            error={err("age.min")}
            preview={preview("age.min", "years")}
          />

          <div className="flex flex-col gap-4">
            <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
              Other limits from the notification
            </h3>
            {draft.rows.map((row, index) => (
              <div key={index} className="flex flex-col gap-4 border border-line p-4">
                <div className="flex flex-wrap items-start gap-4">
                  <Field
                    label="Category"
                    error={err(`age.rows.${index}.who`)}
                    className="min-w-48 flex-1"
                  >
                    <Combobox
                      options={[ANY_CATEGORY, ...optionsOf(reservation, [row.category])]}
                      value={row.category}
                      onValueChange={(category) => patchRow(index, { category })}
                      searchPlaceholder="Search categories"
                    />
                  </Field>
                  <ChipPicker
                    label="Status"
                    options={optionsOf(statuses, row.flags)}
                    value={row.flags}
                    onChange={(flags) => patchRow(index, { flags })}
                    placeholder="Add a status"
                    searchPlaceholder="Search statuses"
                    hint="All of these must apply."
                    className="min-w-48 flex-1"
                  />
                </div>
                <LimitEntry
                  label="Limit"
                  modes={MAX_MODES}
                  mode={row.limit.mode}
                  value={row.limit.value}
                  onChange={(next) => patchRow(index, { limit: next as LimitRowDraft["limit"] })}
                  error={err(`age.rows.${index}`)}
                  preview={preview(`age.rows.${index}`, "years, as printed")}
                />
                <div>
                  <Button onClick={() => set({ rows: draft.rows.filter((_, i) => i !== index) })}>
                    Remove limit
                  </Button>
                </div>
              </div>
            ))}

            {profile.category === undefined ? (
              <p className="text-small text-ink-2">
                <Link href="/profile" className="font-semibold underline">
                  Complete your profile
                </Link>{" "}
                and this form will ask whether the notification gives your category a different
                limit.
              </p>
            ) : (
              uncovered.map((key) => (
                <div
                  key={key}
                  className="flex flex-wrap items-center gap-3 rounded-sm border border-dashed border-ink-3 p-4"
                >
                  <p className="min-w-64 flex-1 text-body">
                    Does the notification give <strong>{labelOf(lookups.categories, key)}</strong> a
                    different limit? Leaving it out means no relaxation.
                  </p>
                  <Button onClick={() => addRowFor(key)}>
                    Add a limit for {labelOf(lookups.categories, key)}
                  </Button>
                </div>
              ))
            )}
            <div>
              <Button
                onClick={() =>
                  set({
                    rows: [
                      ...draft.rows,
                      { category: "", flags: [], limit: { mode: "not_above", value: "" } },
                    ],
                  })
                }
              >
                Add another limit
              </Button>
            </div>
          </div>

          {result.misaligned.length > 0 && (
            <div className="flex flex-col gap-2 rounded-sm border border-warn bg-warn-bg p-4 text-warn">
              <p className="text-body font-semibold">A year count cannot say exactly that.</p>
              <ul className="flex flex-col gap-1 text-body">
                {result.misaligned.map((m) => (
                  <li key={m.path}>
                    You typed <span className="font-mono">{m.typed}</span>, but {m.years} years on{" "}
                    <span className="font-mono">{draft.asOn}</span> also covers birth dates back to{" "}
                    <span className="font-mono">{m.boundary}</span>.
                  </li>
                ))}
              </ul>
              <Checkbox
                checked={confirmed}
                onChange={(event) =>
                  set({ confirmedBounds: event.target.checked ? result.signature : "" })
                }
                aria-describedby={err("age.confirm") ? "age-confirm-error" : undefined}
              >
                Store the year count and add a manual check for borderline birth dates
              </Checkbox>
              {err("age.confirm") && (
                <p id="age-confirm-error" role="alert" className="text-caption font-semibold">
                  {err("age.confirm")}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
