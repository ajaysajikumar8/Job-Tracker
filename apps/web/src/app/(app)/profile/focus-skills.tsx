"use client";

import { useTransition } from "react";
import { RemovableChips } from "../../../components/ui/chip-picker";
import { removeFocusSkillAction } from "./actions";

/** What the user chose to work on next. Added when an application is closed as rejected. */
export function FocusSkills({ skills }: { skills: string[] }) {
  const [pending, start] = useTransition();
  return (
    <section aria-labelledby="focus" className="mt-10 flex max-w-3xl flex-col gap-2">
      <h2 id="focus" className="font-display text-brand font-bold tracking-[-0.02em]">
        Focus skills
      </h2>
      {skills.length === 0 ? (
        <p className="text-small text-ink-2">
          None yet. You can choose them when you close an application as rejected.
        </p>
      ) : (
        <RemovableChips
          values={skills}
          disabled={pending}
          onRemove={(skill) => start(() => removeFocusSkillAction(skill))}
        />
      )}
    </section>
  );
}
