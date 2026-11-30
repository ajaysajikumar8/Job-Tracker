"use client";

import { useMemo } from "react";
import type { Lookups } from "../../db/repositories/lookups";
import { type CriteriaDraft, draftToCriteria, type OptionDraft } from "../../eligibility/draft";
import { FormSection as Section } from "../form-section";
import { optionsOf } from "../lookup-options";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { ChipPicker } from "../ui/chip-picker";
import { Field, Input } from "../ui/field";
import { Select } from "../ui/select";
import { AgeSection } from "./age-section";

type Props = {
  value: CriteriaDraft;
  onChange: (next: CriteriaDraft) => void;
  lookups: Lookups;
  /** The profile's own category and statuses, for the "does the notification give you…" line. */
  profile: { category?: string; flags?: string[] };
  /** The job's last date of application, for the cutoff preset. */
  deadline?: string;
  /** The host turns this on after a failed save, so fields are not flagged while still being typed. */
  showErrors?: boolean;
};

const BLANK_OPTION: OptionDraft = {
  minLevel: "",
  disciplines: [],
  mustBeCompletedBy: "",
  allowFinalYear: false,
};

/**
 * The eligibility part of the job form (ADR 0010). It edits a draft; the host turns it into stored
 * criteria with `draftToCriteria` when saving.
 */
export function CriteriaFields({ value, onChange, lookups, profile, deadline, showErrors }: Props) {
  const result = useMemo(() => draftToCriteria(value), [value]);
  const set = (patch: Partial<CriteriaDraft>) => onChange({ ...value, ...patch });
  const err = (path: string) => (showErrors ? result.errors[path] : undefined);
  const patchOption = (index: number, patch: Partial<OptionDraft>) =>
    set({ options: value.options.map((o, i) => (i === index ? { ...o, ...patch } : o)) });

  return (
    <div>
      <Section
        title="Age"
        hint="As the notification states it. Limits are stored as completed years."
      >
        <AgeSection
          draft={value}
          set={set}
          onChange={onChange}
          result={result}
          err={err}
          lookups={lookups}
          profile={profile}
          deadline={deadline}
        />
      </Section>

      <Section title="Qualification" hint="Any one of these options is enough.">
        {value.options.map((option, index) => (
          <div key={index} className="flex flex-col gap-4 border border-line p-4">
            <div className="flex flex-wrap items-start gap-4">
              <Field
                label="Lowest level accepted"
                error={err(`options.${index}.minLevel`)}
                className="min-w-48 flex-1"
              >
                <Select
                  options={optionsOf(lookups.levels, [option.minLevel])}
                  value={option.minLevel || undefined}
                  onValueChange={(minLevel) => patchOption(index, { minLevel })}
                  placeholder="Choose a level"
                />
              </Field>
              <Field
                label="Completed by"
                hint="Optional"
                error={err(`options.${index}.mustBeCompletedBy`)}
                className="w-48"
              >
                <Input
                  type="date"
                  className="font-mono"
                  value={option.mustBeCompletedBy}
                  onChange={(event) =>
                    patchOption(index, { mustBeCompletedBy: event.target.value })
                  }
                />
              </Field>
            </div>
            <ChipPicker
              label="Accepted disciplines"
              hint="Leave empty to accept any discipline."
              options={optionsOf(lookups.disciplines, option.disciplines)}
              value={option.disciplines}
              onChange={(disciplines) => patchOption(index, { disciplines })}
              placeholder="Add a discipline"
              searchPlaceholder="Search disciplines"
            />
            <Checkbox
              checked={option.allowFinalYear}
              onChange={(event) => patchOption(index, { allowFinalYear: event.target.checked })}
            >
              Final-year candidates may apply
            </Checkbox>
            <div>
              <Button onClick={() => set({ options: value.options.filter((_, i) => i !== index) })}>
                Remove option
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button onClick={() => set({ options: [...value.options, BLANK_OPTION] })}>
            Add an accepted qualification
          </Button>
        </div>
      </Section>

      <Section
        title="Who can apply"
        hint="Leave a list empty if the notification has no such rule."
      >
        <ChipPicker
          label="Open only to domiciles of"
          options={optionsOf(lookups.regions, value.domicileRegions)}
          value={value.domicileRegions}
          onChange={(domicileRegions) => set({ domicileRegions })}
          placeholder="Add a state or union territory"
          searchPlaceholder="Search states"
        />
        <ChipPicker
          label="Open only to these categories"
          hint="A post reserved for a status, such as ex-servicemen, is open to people with that status too."
          options={optionsOf(lookups.categories, value.allowedCategories)}
          value={value.allowedCategories}
          onChange={(allowedCategories) => set({ allowedCategories })}
          placeholder="Add a category or status"
          searchPlaceholder="Search categories"
        />
      </Section>

      <Section
        title="Checks I do myself"
        hint="Things the app cannot judge, such as height, experience or gender rules."
      >
        {value.manualChecks.map((line, index) => (
          <div key={index} className="flex flex-wrap items-end gap-3">
            <Field label={`Check ${index + 1}`} className="min-w-64 flex-1">
              <Input
                value={line}
                maxLength={200}
                onChange={(event) =>
                  set({
                    manualChecks: value.manualChecks.map((l, i) =>
                      i === index ? event.target.value : l,
                    ),
                  })
                }
              />
            </Field>
            <Button
              onClick={() =>
                set({ manualChecks: value.manualChecks.filter((_, i) => i !== index) })
              }
            >
              Remove
            </Button>
          </div>
        ))}
        <div>
          <Button onClick={() => set({ manualChecks: [...value.manualChecks, ""] })}>
            Add a check
          </Button>
        </div>
      </Section>
    </div>
  );
}
