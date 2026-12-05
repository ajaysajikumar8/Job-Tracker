"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AddChips } from "../../../../components/ui/add-chips";
import { Button } from "../../../../components/ui/button";
import { ChipPicker } from "../../../../components/ui/chip-picker";
import { Field, Textarea } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { useToast } from "../../../../components/ui/toast";
import {
  availableTransitions,
  REJECTION_LABELS,
  STAGE_LABELS,
  type Stage,
} from "../../../../jobs/lifecycle";
import { skillsNamedIn } from "../../../../jobs/skills-in-text";
import { changeStageAction } from "../actions";

type Props = {
  jobId: string;
  applicationId: string;
  stage: string;
  /** The job's skills and the user's own: the ones a note is searched for. */
  knownSkills: string[];
  /** Offered in the focus skills picker. */
  skillOptions: string[];
  /** Already on the focus list. */
  focusSkills: string[];
};

const REASONS = Object.entries(REJECTION_LABELS).map(([value, label]) => ({ value, label }));

/** Moves the application to its next stage, closes it, or reopens a closed one. */
export function StagePanel({
  jobId,
  applicationId,
  stage,
  knownSkills,
  skillOptions,
  focusSkills,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const targets = availableTransitions(stage);
  const reopening = stage === "REJECTED";
  const [to, setTo] = useState<string>(targets[0] ?? "");
  const [reason, setReason] = useState<string>();
  const [note, setNote] = useState("");
  const [focus, setFocus] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (targets.length === 0) return null;

  const postMortem = to === "REJECTED" && reason === "rejected";
  const listed = new Set(focusSkills.map((skill) => skill.toLowerCase()));
  const chosen = new Set(focus.map((skill) => skill.toLowerCase()));
  const options = skillOptions.filter((skill) => !listed.has(skill.toLowerCase()));
  const named = postMortem
    ? skillsNamedIn(note, knownSkills).filter(
        (skill) => !listed.has(skill.toLowerCase()) && !chosen.has(skill.toLowerCase()),
      )
    : [];
  const focusError = Object.entries(errors).find(([path]) => path.startsWith("focus_skills"))?.[1];

  async function submit() {
    setBusy(true);
    setErrors({});
    const result = await changeStageAction(jobId, applicationId, {
      to,
      ...(to === "REJECTED" && reason ? { rejection_reason: reason } : {}),
      note,
      ...(postMortem ? { focus_skills: focus } : {}),
    });
    setBusy(false);
    if (!result.ok) return setErrors(result.errors);
    toast({ title: reopening ? "Reopened" : "Stage updated" });
    setNote("");
    setFocus([]);
    setReason(undefined);
    setTo(availableTransitions(to)[0] ?? "");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        <Field label={reopening ? "Reopen as" : "Move to"} className="w-52">
          <Select
            options={targets.map((value) => ({ value, label: STAGE_LABELS[value as Stage] }))}
            value={to}
            onValueChange={setTo}
          />
        </Field>
        {to === "REJECTED" && (
          <Field label="Why it was closed" error={errors.rejection_reason} className="w-60">
            <Select
              options={REASONS}
              value={reason}
              onValueChange={setReason}
              placeholder="Choose a reason"
            />
          </Field>
        )}
      </div>
      <Field
        label={postMortem ? "What went wrong?" : "Note"}
        hint={
          postMortem
            ? "Optional. Saved as your post-mortem, and kept even if you reopen this later."
            : to === "REJECTED"
              ? "Optional. It is kept in the history, even if you reopen this later."
              : "Optional."
        }
        error={errors.note}
        className="max-w-xl"
      >
        <Textarea value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {postMortem && (
        <ChipPicker
          allowCreate
          label="Focus skills to add"
          hint="Optional. What to work on next."
          options={options.map((skill) => ({ value: skill, label: skill }))}
          value={focus}
          onChange={setFocus}
          placeholder="Add a skill"
          searchPlaceholder="Search or type a skill"
          emptyText="Type a skill to add it."
          error={focusError}
          className="max-w-xl"
        >
          {named.length > 0 && (
            <div className="mt-2">
              <p className="text-small text-ink-3">Named in your note:</p>
              <AddChips
                skills={named}
                onAdd={(skill) => setFocus([...focus, skill])}
                action="add to focus skills"
              />
            </div>
          )}
        </ChipPicker>
      )}
      {errors.root && (
        <p role="alert" className="text-body font-semibold text-bad">
          {errors.root}
        </p>
      )}
      <div>
        <Button loading={busy} onClick={submit} variant={to === "REJECTED" ? "danger" : "default"}>
          {reopening ? "Reopen" : to === "REJECTED" ? "Close application" : "Move"}
        </Button>
      </div>
    </div>
  );
}
