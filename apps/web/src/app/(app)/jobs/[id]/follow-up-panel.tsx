"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Field, Input } from "../../../../components/ui/field";
import { useToast } from "../../../../components/ui/toast";
import { followUpAction, saveRecruiterAction } from "../actions";

type Props = {
  jobId: string;
  applicationId: string;
  recruiterName: string | null;
  recruiterContact: string | null;
  lastContactAt: number | null;
  nextActionDue: string | null;
  /** Follow-ups apply only while an application is waiting for a reply. */
  waiting: boolean;
};

/** Drops a button past a field's label and gap, so it lines up with the input rather than the hint. */
const besideInput = "mt-[calc(var(--text-table)*var(--text-table--line-height)+--spacing(1.5))]";

/** Recruiter details and the "Followed up" button for a private application. */
export function FollowUpPanel({
  jobId,
  applicationId,
  recruiterName,
  recruiterContact,
  lastContactAt,
  nextActionDue,
  waiting,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState(recruiterName ?? "");
  const [contact, setContact] = useState(recruiterContact ?? "");
  const [snooze, setSnooze] = useState("");
  const [busy, setBusy] = useState<"recruiter" | "followup">();
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function run(
    kind: "recruiter" | "followup",
    action: () => Promise<{ ok: true } | { ok: false; errors: Record<string, string> }>,
    done: string,
  ) {
    setBusy(kind);
    setErrors({});
    const result = await action();
    setBusy(undefined);
    if (!result.ok) return setErrors(result.errors);
    toast({ title: done });
    if (kind === "followup") setSnooze("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-4">
        <Field label="Recruiter" hint="Optional" error={errors.recruiter_name} className="w-56">
          <Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field
          label="Contact"
          hint="Email or phone. Needed for follow-up reminders."
          error={errors.recruiter_contact}
          className="min-w-64 flex-1"
        >
          <Input
            value={contact}
            maxLength={300}
            onChange={(event) => setContact(event.target.value)}
          />
        </Field>
        <Button
          className={besideInput}
          loading={busy === "recruiter"}
          disabled={busy !== undefined}
          onClick={() =>
            run(
              "recruiter",
              () =>
                saveRecruiterAction(jobId, applicationId, {
                  recruiter_name: name,
                  recruiter_contact: contact,
                }),
              "Recruiter saved",
            )
          }
        >
          Save recruiter
        </Button>
      </div>
      {errors.root && (
        <p role="alert" className="text-body font-semibold text-bad">
          {errors.root}
        </p>
      )}

      {waiting && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <p className="text-body text-ink-2">
            {lastContactAt
              ? `Last followed up ${new Date(lastContactAt).toLocaleDateString()}.`
              : "Not followed up yet."}
            {nextActionDue && (
              <>
                {" "}
                Reminder snoozed until <span className="font-mono">{nextActionDue}</span>.
              </>
            )}
          </p>
          <div className="flex flex-wrap items-start gap-4">
            <Field
              label="Remind me again on"
              hint="Optional. Leave empty to use the usual delay."
              error={errors.snooze_until}
              className="w-56"
            >
              <Input
                type="date"
                className="font-mono"
                value={snooze}
                onChange={(event) => setSnooze(event.target.value)}
              />
            </Field>
            <Button
              className={besideInput}
              loading={busy === "followup"}
              disabled={busy !== undefined}
              onClick={() =>
                run(
                  "followup",
                  () => followUpAction(jobId, applicationId, { snooze_until: snooze }),
                  "Follow-up recorded",
                )
              }
            >
              Followed up
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
