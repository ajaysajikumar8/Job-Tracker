"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "../../components/cn";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "../../components/ui/dialog";
import { useToast } from "../../components/ui/toast";
import type { Reminder } from "../../jobs/reminders";
import { closeStaleAction, dismissReminderAction } from "./dashboard-actions";

/** Reminders derived from current data. Dismissing one hides it until its trigger changes. */
export function ReminderList({ reminders }: { reminders: Reminder[] }) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  async function dismiss(reminder: Reminder) {
    setBusy(`${reminder.type}|${reminder.subject}`);
    setError(undefined);
    const result = await dismissReminderAction({
      type: reminder.type,
      subject: reminder.subject,
      trigger_key: reminder.triggerKey,
    });
    setBusy(undefined);
    if (!result.ok) setError(result.error);
  }

  if (reminders.length === 0) {
    return <p className="text-body text-ink-2">Nothing needs your attention right now.</p>;
  }
  return (
    <>
      <ul className="flex flex-col gap-3">
        {reminders.map((reminder) => (
          <li
            key={`${reminder.type}|${reminder.subject}|${reminder.triggerKey}`}
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-sm border p-4",
              reminder.severity === "bad"
                ? "border-bad bg-bad-bg text-bad"
                : "border-warn bg-warn-bg text-warn",
            )}
          >
            <p className="min-w-64 flex-1 text-body">{reminder.message}</p>
            {reminder.type === "cold_applications" ? (
              <CloseStale reminder={reminder} />
            ) : (
              <Button asChild>
                <Link
                  href={reminder.href ?? (reminder.jobId ? `/jobs/${reminder.jobId}` : "/private")}
                >
                  {reminder.actionLabel ?? "Open"}
                </Link>
              </Button>
            )}
            <Button
              loading={busy === `${reminder.type}|${reminder.subject}`}
              disabled={busy !== undefined}
              onClick={() => dismiss(reminder)}
            >
              Dismiss
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-body font-semibold text-bad">
          {error}
        </p>
      )}
    </>
  );
}

/** Lists the silent applications and closes only the ones the user ticks. */
function CloseStale({ reminder }: { reminder: Reminder }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const items = reminder.items ?? [];

  async function close() {
    setBusy(true);
    setError(undefined);
    const result = await closeStaleAction(chosen);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    toast({ title: `${result.closed} closed as no response` });
    setOpen(false);
    setChosen([]);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Review</Button>
      </DialogTrigger>
      <DialogContent
        title="Close applications with no response?"
        description="Nothing is closed unless you tick it. Closed applications can be reopened later."
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button variant="danger" loading={busy} disabled={chosen.length === 0} onClick={close}>
              Close {chosen.length} selected
            </Button>
          </>
        }
      >
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.applicationId}>
              <Checkbox
                checked={chosen.includes(item.applicationId)}
                onChange={(event) =>
                  setChosen(
                    event.target.checked
                      ? [...chosen, item.applicationId]
                      : chosen.filter((id) => id !== item.applicationId),
                  )
                }
              >
                <span>
                  {item.title} <span className="text-ink-2">at {item.organization}</span>
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-body font-semibold text-bad">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
