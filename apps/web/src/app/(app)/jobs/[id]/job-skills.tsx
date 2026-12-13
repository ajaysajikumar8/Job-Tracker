"use client";

import { useTransition } from "react";
import { cn } from "../../../../components/cn";
import { Button } from "../../../../components/ui/button";
import type { JobSkillStatus } from "../../../../db/repositories/skills";
import { skillKey } from "../../../../jobs/skill-gap";
import { retryJobSkillsAction } from "../actions";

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
  if (skills === null && task === null) return null; // AI never ran for this job

  return (
    <section aria-labelledby="skills" className="flex flex-col gap-2">
      <h2 id="skills" className="font-display text-brand font-bold tracking-[-0.02em]">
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
            {skills.map((skill) => {
              const has = mine.has(skillKey(skill));
              return (
                <li
                  key={skill}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-small",
                    has ? "border-ok bg-ok-bg text-ok" : "border-ink-3",
                  )}
                >
                  {has && <span aria-hidden="true" className="size-2 rounded-full bg-ok" />}
                  {skill}
                  {has && <span className="sr-only">, on your profile</span>}
                </li>
              );
            })}
          </ul>
          {own.length > 0 && (
            <p className="text-small text-ink-2">
              Highlighted skills are on your profile. They are matched by name, so a different
              spelling is not highlighted.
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
