"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, type FieldPath, useForm } from "react-hook-form";
import { acceptItemAction } from "../../app/(app)/backlog/actions";
import { saveJobAction } from "../../app/(app)/jobs/actions";
import type { Lookups } from "../../db/repositories/lookups";
import { type JobData, type JobInput, jobInputSchema } from "../../db/validation";
import { criteriaToDraft, draftToCriteria, hasCriteria } from "../../eligibility/draft";
import type { EligibilityCriteria } from "../../eligibility/types";
import { canonical } from "../../jobs/fields";
import {
  breakdownFromDraft,
  draftFromBreakdown,
  type VacancyBreakdown,
} from "../../jobs/vacancies";
import { CriteriaFields } from "../eligibility/criteria-fields";
import { FormSection as Section } from "../form-section";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { Field, Input, Textarea } from "../ui/field";
import { Select } from "../ui/select";
import { useToast } from "../ui/toast";
import { BreakdownFields } from "./breakdown-fields";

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
    breakdown?: VacancyBreakdown | null;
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

/** An emptied box counts the same as one that was never filled. */
const filled = (record: object) =>
  Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) => value !== undefined && value !== "" && !Number.isNaN(value),
    ),
  );

/**
 * Asks before unsaved input is lost to a link, Cancel, a reload or a closed tab. The browser's Back
 * button is not covered: the App Router has no way to stop it.
 */
function useLeaveGuard(hasChanges: () => boolean) {
  const router = useRouter();
  const returnFocus = useReturnFocus();
  const released = useRef(false);
  const [exit, setExit] = useState<() => void>();
  const unsaved = () => !released.current && hasChanges();

  useEffect(() => {
    // On the window, in the capture phase, so it runs before the link's own handler.
    const onClick = (event: MouseEvent) => {
      const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
      if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
      const link = (event.target as Element).closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")) return;
      if (link.target && link.target !== "_self") return;
      // Another site is a page unload, which the browser's own warning covers.
      if (link.origin !== location.origin) return;
      if (link.pathname === location.pathname && link.search === location.search) return;
      if (!unsaved()) return;
      event.preventDefault();
      event.stopPropagation();
      returnFocus.remember(link);
      setExit(() => () => router.push(link.pathname + link.search + link.hash));
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (unsaved()) event.preventDefault();
    };
    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  });

  return {
    /** Call once the input is saved. */
    release: () => {
      released.current = true;
    },
    cancel: (opener: HTMLElement) => {
      if (!unsaved()) return router.back();
      returnFocus.remember(opener);
      setExit(() => () => router.back());
    },
    dialog: (
      <Dialog open={exit !== undefined} onOpenChange={(open) => !open && setExit(undefined)}>
        <DialogContent
          title="Leave without saving?"
          description="What you have typed here will be lost."
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep editing</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  setExit(undefined);
                  exit?.();
                }}
              >
                Leave
              </Button>
            </>
          }
        />
      </Dialog>
    ),
  };
}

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
  const defaultValues = initial?.values ?? { sector_type: sector, organization: "", title: "" };
  const [draft, setDraft] = useState(() => criteriaToDraft(initial?.criteria));
  const [showCriteriaErrors, setShowCriteriaErrors] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [seats, setSeats] = useState(() => draftFromBreakdown(initial?.breakdown));
  const [seatErrors, setSeatErrors] = useState<Record<string, string>>({});
  const {
    register,
    control,
    handleSubmit,
    setError,
    watch,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<JobInput, unknown, JobData>({
    resolver: zodResolver(jobInputSchema),
    defaultValues,
  });
  const snapshot = (values: object) => canonical([filled(values), draft, filled(seats)]);
  // Taken on the first render, before anything can have been typed.
  const [untouched] = useState(() => snapshot(defaultValues));
  const leaveGuard = useLeaveGuard(() => snapshot(getValues()) !== untouched);
  const err = (field: Exclude<keyof JobInput, "eligibility_criteria">) =>
    (errors[field] as { message?: string } | undefined)?.message;

  const typedTotal = watch("vacancies");
  const typedUrl = watch("source_url")?.trim();
  // Needs a host, so a bare "https://" offers nothing to open.
  const openUrl = typedUrl && /^https?:\/\/[^\s/]+\.[^\s/]/i.test(typedUrl) ? typedUrl : null;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    setSeatErrors({});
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
    // Sent only when it changed, so a save that does not touch it leaves what is stored.
    let breakdown: Pick<JobInput, "vacancy_breakdown"> = {};
    if (government) {
      const typed = breakdownFromDraft(seats);
      if (typed.invalid.length > 0) {
        setSeatErrors(
          Object.fromEntries(typed.invalid.map((key) => [key, "Enter a whole number"])),
        );
        return;
      }
      if (canonical(typed.breakdown) !== canonical(initial?.breakdown ?? {})) {
        breakdown = { vacancy_breakdown: typed.breakdown };
      }
    }
    const input = { ...values, ...criteria, ...breakdown };
    let saved: { ok: true; id: string } | { ok: false; errors: Record<string, string> };
    if (backlogItemId) {
      const accepted = await acceptItemAction(backlogItemId, input);
      saved = accepted.ok ? { ok: true, id: accepted.jobId } : accepted;
    } else {
      saved = await saveJobAction(jobId ?? null, input);
    }
    if (!saved.ok) {
      for (const [path, message] of Object.entries(saved.errors)) {
        const [field, key] = path.split(".");
        if (field === "vacancy_breakdown" && key) {
          setSeatErrors((current) => ({ ...current, [key]: message }));
        } else if (path === "root") setFormError(message);
        else setError(path as FieldPath<JobInput>, { message });
      }
      return;
    }
    leaveGuard.release();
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

      {government && (
        <BreakdownFields
          value={seats}
          onChange={setSeats}
          categories={lookups.categories}
          total={Number.isFinite(typedTotal) ? typedTotal : undefined}
          errors={seatErrors}
        />
      )}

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
          <div className="flex gap-2">
            <Input
              type="url"
              inputMode="url"
              placeholder="https://"
              className="min-w-0 flex-1"
              {...register("source_url", { setValueAs: (v) => v || undefined })}
            />
            {openUrl && (
              <Button asChild className="shrink-0">
                <a href={openUrl} target="_blank" rel="noopener noreferrer">
                  Open<span className="sr-only"> the link (opens in a new tab)</span>
                </a>
              </Button>
            )}
          </div>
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
        <Button onClick={(event) => leaveGuard.cancel(event.currentTarget)} disabled={isSubmitting}>
          Cancel
        </Button>
      </div>
      {leaveGuard.dialog}
    </form>
  );
}
