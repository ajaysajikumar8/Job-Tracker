"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { availableTransitions, STAGE_LABELS, type Stage } from "../../jobs/lifecycle";
import { addJob, deleteJob, editJob, moveJob } from "../../local/records";
import {
  type JobFields,
  jobFieldsSchema,
  type LocalJob,
  REASONS,
  SECTOR_LABELS,
  SECTORS,
} from "../../local/schema";
import { keepStorage } from "../../local/store";
import { Button } from "../ui/button";
import { Dialog, DialogContent, useReturnFocus } from "../ui/dialog";
import { Field, Input, Textarea } from "../ui/field";
import { Select } from "../ui/select";
import { StageChip } from "../ui/status-chip";
import { useToast } from "../ui/toast";
import { focusFallback } from "./focus";
import { useGuard } from "./use-guard";
import type { Update } from "./use-local-state";

const REASON_LABELS = {
  rejected: "Turned down",
  no_response: "No response",
  withdrawn: "I withdrew",
} as const;
const reasonOptions = REASONS.map((value) => ({ value, label: REASON_LABELS[value] }));
const sectorOptions = SECTORS.map((value) => ({ value, label: SECTOR_LABELS[value] }));

/** The form holds every field as text; an empty date means none. */
const toForm = (job?: LocalJob) => ({
  organisation: job?.organisation ?? "",
  title: job?.title ?? "",
  sector: job?.sector ?? "PRIVATE",
  link: job?.link ?? "",
  deadlineOn: job?.deadlineOn ?? "",
  followUpOn: job?.followUpOn ?? "",
  notes: job?.notes ?? "",
});

type Props = { job?: LocalJob; update: Update; onClose: () => void };

export function JobDialog({ job, update, onClose }: Props) {
  const [opened] = useState(() => toForm(job));
  const [form, setForm] = useState(opened);
  const formRef = useRef<HTMLFormElement>(null);
  /** The dialog has no trigger, so focus is sent back to whatever had it when this opened. */
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const returnFocus = (event: Event) => {
    event.preventDefault();
    if (opener?.isConnected) opener.focus();
    else focusFallback("all");
  };
  const [openedAt] = useState(() => performance.now());
  /** The second click of a double-click that opened this lands outside it. */
  const ignoreEarly = (event: Event) => {
    if (performance.now() - openedAt < 500) event.preventDefault();
  };
  const toast = useToast();
  /** True once this dialog is closing by the user's own doing. */
  const handled = useRef(false);
  const lost = useRef(false);
  const close = () => {
    handled.current = true;
    onClose();
  };
  const [errors, setErrors] = useState<Partial<Record<keyof JobFields, string>>>({});
  const [reason, setReason] = useState<(typeof REASONS)[number]>();
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const asked = useReturnFocus();
  const unasked = useReturnFocus();

  /** A half-typed date reads as empty, so it is asked of the input itself. */
  const halfTyped = (name: "deadlineOn" | "followUpOn") =>
    (formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.validity.badInput;

  const typed = () =>
    Object.entries(form).some(([name, value]) => value !== opened[name as keyof typeof opened]) ||
    Boolean(halfTyped("deadlineOn")) ||
    Boolean(halfTyped("followUpOn"));

  function requestClose() {
    if (deleting) return setDeleting(false);
    if (!typed()) return close();
    // Already asking: focus must still go back to the form, not to the question.
    if (discarding) return;
    asked.remember(document.activeElement as HTMLElement);
    setDiscarding(true);
  }

  useGuard(requestClose, () => !handled.current && typed());

  // Removed by another tab while open: say so if something typed goes with it.
  lost.current = typed();
  useEffect(
    () => () => {
      if (!handled.current && lost.current) {
        toast({
          title: "That application was removed elsewhere",
          description: "What you had typed for it was not saved.",
        });
        focusFallback("all");
      }
    },
    [toast],
  );

  /** The dialog closes only once the change is stored; a failure has already been said. */
  async function apply(change: Parameters<Update>[0]) {
    setSaving(true);
    handled.current = true;
    try {
      await update(change);
      onClose();
    } catch {
      handled.current = false;
      setSaving(false);
    }
  }

  /** The form's values, or the errors to show and nothing. */
  function read(): JobFields | null {
    const parsed = jobFieldsSchema.safeParse({
      ...form,
      deadlineOn: form.deadlineOn || null,
      followUpOn: form.followUpOn || null,
    });
    const found: typeof errors = Object.fromEntries(
      parsed.error?.issues.map((issue) => [issue.path[0], issue.message]) ?? [],
    );
    // A half-typed date reads as empty, which would silently save as "no date".
    for (const name of ["deadlineOn", "followUpOn"] as const) {
      if (halfTyped(name)) found[name] = "Finish the date, or clear it";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() => {
        const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        field?.focus();
        // The message under it has to be seen too.
        field?.parentElement?.scrollIntoView({ block: "nearest" });
      });
    }
    return parsed.success && Object.keys(found).length === 0 ? parsed.data : null;
  }

  /** Only what was changed in this dialog. */
  const changesIn = (data: JobFields): Partial<JobFields> =>
    Object.fromEntries(
      Object.entries(data).filter(([name]) => {
        const key = name as keyof JobFields;
        return form[key] !== opened[key];
      }),
    );

  function save(event: FormEvent) {
    event.preventDefault();
    const data = read();
    if (!data) return;
    if (!job) {
      keepStorage();
      return apply((state) => addJob(state, data, Date.now()));
    }
    const changes = changesIn(data);
    if (Object.keys(changes).length === 0) return close();
    return apply((state) => editJob(state, job.id, changes, Date.now()));
  }

  /** A stage move saves what was typed with it. */
  const move = (to: Stage) => {
    const data = read();
    if (!job || !data) return;
    const changes = changesIn(data);
    apply((state) => {
      const moved = moveJob(state, job.id, to, reason ?? null, Date.now());
      return Object.keys(changes).length ? editJob(moved, job.id, changes, Date.now()) : moved;
    });
  };

  const text = (name: Exclude<keyof typeof form, "sector" | "notes">) => ({
    name,
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  const next = job ? availableTransitions(job.stage) : [];

  return (
    <Dialog open onOpenChange={(value) => !value && requestClose()}>
      <DialogContent
        title={job ? "Edit application" : "Add application"}
        onCloseAutoFocus={returnFocus}
        onPointerDownOutside={ignoreEarly}
        // The scroll padding keeps a focused field clear of the buttons that stay at the bottom.
        className="scroll-pb-24 [overflow-wrap:anywhere]"
      >
        {job && (
          <section aria-label="Stage" className="flex flex-col gap-3 border-b border-line pb-4">
            <p className="flex items-center gap-2 text-table">
              Now at <StageChip stage={job.stage} />
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span aria-hidden="true" className="text-table font-semibold">
                Move to
              </span>
              {next
                .filter((to) => to !== "REJECTED")
                .map((to) => (
                  <Button
                    key={to}
                    aria-label={`Move to ${STAGE_LABELS[to]}`}
                    disabled={saving}
                    onClick={() => move(to)}
                  >
                    {STAGE_LABELS[to]}
                  </Button>
                ))}
            </div>
            {next.includes("REJECTED") && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Field label="Why did it end?" className="sm:flex-1">
                  <Select
                    options={reasonOptions}
                    value={reason}
                    onValueChange={(value) => setReason(value as (typeof REASONS)[number])}
                  />
                </Field>
                <Button
                  disabled={saving || !reason}
                  aria-describedby={reason ? undefined : "reject-why"}
                  onClick={() => move("REJECTED")}
                >
                  Move to Rejected
                </Button>
              </div>
            )}
            {next.includes("REJECTED") && !reason && (
              <p id="reject-why" className="text-caption text-ink-3">
                Choose a reason to move it to Rejected.
              </p>
            )}
          </section>
        )}
        <form ref={formRef} onSubmit={save} noValidate className="flex flex-col gap-4">
          <Field label="Organisation" error={errors.organisation}>
            <Input {...text("organisation")} />
          </Field>
          <Field label="Role" error={errors.title}>
            <Input {...text("title")} />
          </Field>
          <Field label="Sector">
            <Select
              options={sectorOptions}
              value={form.sector}
              onValueChange={(sector) => setForm({ ...form, sector: sector as LocalJob["sector"] })}
            />
          </Field>
          <Field label="Link" error={errors.link}>
            <Input type="url" inputMode="url" {...text("link")} />
          </Field>
          {job?.link && (
            <a
              href={job.link}
              target="_blank"
              rel="noreferrer"
              className="text-table font-semibold underline"
            >
              Open the saved link
            </a>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Last date" error={errors.deadlineOn}>
              <Input type="date" {...text("deadlineOn")} />
            </Field>
            <Field label="Follow up on" error={errors.followUpOn}>
              <Input type="date" {...text("followUpOn")} />
            </Field>
          </div>
          <Field label="Notes" error={errors.notes}>
            <Textarea
              name="notes"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
            />
          </Field>
          {/* Stays in reach however long the form is, except on a very low screen. */}
          <div className="sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap justify-between gap-3 border-t border-line bg-surface px-6 py-3 [@media(max-height:400px)]:static">
            {job ? (
              <Button
                variant="danger"
                onClick={(event) => {
                  unasked.remember(event.currentTarget);
                  setDeleting(true);
                }}
              >
                Delete
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" variant="accent" loading={saving}>
              Save
            </Button>
          </div>
        </form>
        {/* Over the form rather than instead of it, so nothing typed is lost by asking. */}
        <Dialog open={discarding} onOpenChange={setDiscarding}>
          <DialogContent
            onCloseAutoFocus={asked.onCloseAutoFocus}
            title="Discard your changes?"
            description="What you typed has not been saved."
            footer={
              <>
                <Button onClick={() => setDiscarding(false)}>Keep editing</Button>
                <Button variant="danger" onClick={close}>
                  Discard
                </Button>
              </>
            }
          />
        </Dialog>
        {job && (
          <Dialog open={deleting} onOpenChange={setDeleting}>
            <DialogContent
              onCloseAutoFocus={unasked.onCloseAutoFocus}
              title="Delete this application?"
              description={`${job.title} at ${job.organisation}. This cannot be undone.`}
              className="[overflow-wrap:anywhere]"
              footer={
                <>
                  <Button onClick={() => setDeleting(false)}>Cancel</Button>
                  <Button
                    variant="danger"
                    loading={saving}
                    onClick={() => apply((state) => deleteJob(state, job.id, Date.now()))}
                  >
                    Delete application
                  </Button>
                </>
              }
            />
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
