"use client";

import { useTransition } from "react";
import { cn } from "../../../../components/cn";
import { useAddProfileSkill } from "../../../../components/skills/add-skill-button";
import { Button } from "../../../../components/ui/button";
import type { JobSkillStatus } from "../../../../db/repositories/skills";
import { skillKey } from "../../../../jobs/skill-gap";
import { retryJobSkillsAction } from "../actions";

const chip = "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-small";

/** A skill the profile lacks: selecting it adds it. */
function AddableSkill({ skill }: { skill: string }) {
  const { pending, add } = useAddProfileSkill(skill, { fallbackId: "skills" });
  return (
    <button
      type="button"
      onClick={(event) => add(event.currentTarget)}
      disabled={pending}
      aria-busy={pending || undefined}
      className={cn(
        chip,
        "transition-ui cursor-pointer border-ink-3 hover:bg-surface-2 disabled:cursor-wait disabled:opacity-50",
      )}
    >
      <span aria-hidden="true">+</span>
      {skill}
      <span className="sr-only">, add to your profile</span>
    </button>
  );
}

/** Skills the AI found in the description. They are a reading aid: nothing else depends on them being right. */
export function JobSkills({
  jobId,
  status,
  own,
  sample = false,
}: {
  jobId: string;
  status: JobSkillStatus;
  /** The skills on the user's profile, to highlight the ones this job shares. */
  own: readonly string[];
  /** The public demo: the skills are a stored sample, not read by a model. */
  sample?: boolean;
}) {
  const [pending, start] = useTransition();
  const { skills, model, task, reason } = status;
  const mine = new Set(own.map(skillKey));
  const addable = !sample && skills?.some((skill) => !mine.has(skillKey(skill)));
  if (skills === null && task === null) return null; // AI never ran for this job

  return (
    <section aria-labelledby="skills" className="flex flex-col gap-2">
      <h2
        id="skills"
        tabIndex={-1}
        className="font-display text-brand font-bold tracking-[-0.02em]"
      >
        Skills
      </h2>
      {task === "waiting" && (
        <p role="status" className="text-small text-ink-3">
          Reading the description…{reason && <span className="font-mono"> ({reason})</span>}
        </p>
      )}
      {task === "failed" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-small text-bad">
          <span>Could not read skills from the description. {reason}</span>
          <Button loading={pending} onClick={() => start(() => retryJobSkillsAction(jobId))}>
            Try again
          </Button>
        </div>
      )}
      {skills && skills.length > 0 && (
        <>
          <ul className="flex flex-wrap gap-1.5">
            {skills.map((skill) =>
              mine.has(skillKey(skill)) ? (
                <li key={skill} className={cn(chip, "border-ok bg-ok-bg text-ok")}>
                  <span aria-hidden="true" className="size-2 rounded-full bg-ok" />
                  {skill}
                  <span className="sr-only">, on your profile</span>
                </li>
              ) : (
                <li key={skill}>
                  {sample ? (
                    <span className={cn(chip, "border-ink-3")}>{skill}</span>
                  ) : (
                    <AddableSkill skill={skill} />
                  )}
                </li>
              ),
            )}
          </ul>
          {(own.length > 0 || addable) && (
            <p className="text-small text-ink-2">
              {own.length > 0 &&
                "Highlighted skills are on your profile. They are matched by name, so a different spelling is not highlighted. "}
              {addable && "Select a skill to add it to your profile."}
            </p>
          )}
          <p className="text-small text-ink-3">
            {sample ? (
              "Sample skills, written by hand for this demo. The app reads them from the description with a model when you run it yourself."
            ) : (
              <>
                Found by <span className="font-mono">{model}</span>. A small model can miss or
                misread skills, so check the description.
              </>
            )}
          </p>
        </>
      )}
      {skills?.length === 0 && task === null && (
        <p className="text-small text-ink-3">No skills were found in the description.</p>
      )}
    </section>
  );
}
