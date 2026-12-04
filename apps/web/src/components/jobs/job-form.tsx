"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, type FieldPath, useForm } from "react-hook-form";
import { acceptItemAction } from "../../app/(app)/backlog/actions";
import { saveJobAction } from "../../app/(app)/jobs/actions";
import type { Lookups } from "../../db/repositories/lookups";
import { type JobData, type JobInput, jobInputSchema } from "../../db/validation";
import { criteriaToDraft, draftToCriteria, hasCriteria } from "../../eligibility/draft";
import type { EligibilityCriteria } from "../../eligibility/types";
import { CriteriaFields } from "../eligibility/criteria-fields";
import { FormSection as Section } from "../form-section";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { Field, Input, Textarea } from "../ui/field";
import { Select } from "../ui/select";
import { useToast } from "../ui/toast";

type Props = {
  sector: "GOVERNMENT" | "PRIVATE";
  /** Set when editing. */
  jobId?: string;
  /** Set when the form turns a Backlog item into a job: saving accepts that item. */
  backlogItemId?: string;
  initial?: {
    values: JobInput;
    criteria: EligibilityCriteria | null;
    criteriaUnreadable: boolean;
  };
  lookups: Lookups;
  organizations: string[];
  profile: { category?: string; flags?: string[] };
};

const NO_WORK_MODEL = "none";
const WORK_MODELS = [
  { value: NO_WORK_MODEL, label: "Not specified" },
  { value: "onsite", label: "On-site" },
  { value: "hybrid", label: "Hybrid" },
  { value: "remote", label: "Remote" },
];

const optionalNumber = (value: string) => (value === "" ? undefined : Number(value));

export function JobForm({
  sector,
  jobId,
  backlogItemId,
  initial,
  lookups,
  organizations,
  profile,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const government = sector === "GOVERNMENT";
  const [draft, setDraft] = useState(() => criteriaToDraft(initial?.criteria));
  const [showCriteriaErrors, setShowCriteriaErrors] = useState(false);
  const [formError, setFormError] = useState<string>();
  const {
    register,
    control,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<JobInput, unknown, JobData>({
    resolver: zodResolver(jobInputSchema),
    defaultValues: initial?.values ?? { sector_type: sector, organization: "", title: "" },
  });
  const err = (field: Exclude<keyof JobInput, "eligibility_criteria">) =>
    (errors[field] as { message?: string } | undefined)?.message;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    let criteria: Pick<JobInput, "eligibility_criteria" | "keep_criteria"> = {};
    if (government) {
      if (initial?.criteriaUnreadable) {
        criteria = { keep_criteria: true };
      } else {
        const result = draftToCriteria(draft);
        if (!result.criteria) {
          setShowCriteriaErrors(true);
          return;
        }
        if (hasCriteria(result.criteria)) criteria = { eligibility_criteria: result.criteria };
      }
    }
    const input = { ...values, ...criteria };
    let saved: { ok: true; id: string } | { ok: false; errors: Record<string, string> };
    if (backlogItemId) {
      const accepted = await acceptItemAction(backlogItemId, input);
      saved = accepted.ok ? { ok: true, id: accepted.jobId } : accepted;
    } else {
      saved = await saveJobAction(jobId ?? null, input);
    }
    if (!saved.ok) {
      for (const [path, message] of Object.entries(saved.errors)) {
        if (path === "root") setFormError(message);
        else setError(path as FieldPath<JobInput>, { message });
      }
      return;
    }
    toast({ title: backlogItemId ? "Job added to your tracker" : "Job saved" });
    router.push(`/jobs/${saved.id}`);
  });

  return (
    <form onSubmit={onSubmit} noValidate className="max-w-3xl">
      <input type="hidden" {...register("sector_type")} />
      <Section title="The job" hint="As the notification or advert names it.">
        <Field label="Organisation" error={err("organization")}>
          <Controller
            control={control}
            name="organization"
            render={({ field }) => {
              const value = field.value ?? "";
              const known = organizations.some((o) => o.toLowerCase() === value.toLowerCase());
              const options = (value && !known ? [value, ...organizations] : organizations).map(
                (o) => ({ value: o, label: o }),
              );
              return (
                <Combobox
                  options={options}
                  value={value || undefined}
                  onValueChange={field.onChange}
                  onCreate={field.onChange}
                  placeholder="Choose or type an organisation"
                  searchPlaceholder="Search or type a name"
                  emptyText="Type a name to add it."
                />
              );
            }}
          />
        </Field>
        <Field label="Job title" error={err("title")}>
          <Input {...register("title")} />
        </Field>
        <div className="flex flex-wrap gap-4">
          <Field label="Work model" hint="Optional" className="w-48">
            <Controller
              control={control}
              name="work_model"
              render={({ field }) => (
                <Select
                  options={WORK_MODELS}
                  value={field.value ?? NO_WORK_MODEL}
                  onValueChange={(next) =>
                    field.onChange(next === NO_WORK_MODEL ? undefined : next)
                  }
                />
              )}
            />
          </Field>
          <Field label="Vacancies" hint="Optional" error={err("vacancies")} className="w-40">
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              className="font-mono"
              {...register("vacancies", { setValueAs: optionalNumber })}
            />
          </Field>
        </div>
      </Section>

      <Section title="Dates and source" hint="The last date drives deadline reminders.">
        <div className="flex flex-wrap gap-4">
          <Field label="Last date to apply" error={err("deadline_on")} className="w-52">
            <Input
              type="date"
              className="font-mono"
              {...register("deadline_on", { setValueAs: (v) => v || undefined })}
            />
          </Field>
          <Field
            label="Time"
            hint="Optional. Empty means end of day."
            error={err("deadline_time")}
            className="w-52"
          >
            <Input
              type="time"
              className="font-mono"
              {...register("deadline_time", { setValueAs: (v) => v || undefined })}
            />
          </Field>
        </div>
        <Field label="Link to the notification" hint="Optional" error={err("source_url")}>
          <Input
            type="url"
            inputMode="url"
            placeholder="https://"
            {...register("source_url", { setValueAs: (v) => v || undefined })}
          />
        </Field>
        <Field
          label="Description"
          hint="Optional. Paste the notification text."
          error={err("description_text")}
        >
          <Textarea {...register("description_text", { setValueAs: (v) => v || undefined })} />
        </Field>
      </Section>

      {government && (
        <>
          <Section title="Eligibility" hint="Copy the limits and rules from the notification.">
            <Field
              label="Notes on the criteria"
              hint="Optional. Keep the original wording here, for example “not above 30”."
              error={err("criteria_note")}
            >
              <Textarea {...register("criteria_note", { setValueAs: (v) => v || undefined })} />
            </Field>
          </Section>
          {initial?.criteriaUnreadable ? (
            <div
              role="alert"
              className="mb-6 rounded-sm border border-bad bg-bad-bg p-4 text-body text-bad"
            >
              The saved criteria could not be read, so they are kept as they are. Saving this form
              will not change them.
            </div>
          ) : (
            <CriteriaFields
              value={draft}
              onChange={setDraft}
              lookups={lookups}
              profile={profile}
              deadline={watch("deadline_on") || undefined}
              showErrors={showCriteriaErrors}
            />
          )}
        </>
      )}

      {formError && (
        <p role="alert" className="mb-4 text-body font-semibold text-bad">
          {formError}
        </p>
      )}
      <div className="flex items-center gap-3 border-t border-ink pt-6">
        <Button type="submit" variant="accent" loading={isSubmitting}>
          {jobId ? "Save changes" : backlogItemId ? "Accept into tracker" : "Add job"}
        </Button>
        <Button onClick={() => router.back()} disabled={isSubmitting}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
