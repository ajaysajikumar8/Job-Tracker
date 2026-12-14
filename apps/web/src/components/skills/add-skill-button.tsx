"use client";

import { useLayoutEffect, useRef, useTransition } from "react";
import { addProfileSkillAction } from "../../app/(app)/profile/actions";
import { Button } from "../ui/button";
import { useToast } from "../ui/toast";

type Props = {
  skill: string;
  /** The skill is on the focus list, which adding it also takes it off. */
  focus?: boolean;
};

export function AddSkillButton({ skill, focus = false }: Props) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const place = useRef<{ list: Element; index: number }>(undefined);

  // The row disappears once the skill is added, so keyboard focus moves to the one that takes its place.
  useLayoutEffect(
    () => () => {
      const at = place.current;
      if (!at) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const rest = at.list.isConnected ? at.list.querySelectorAll("button") : [];
        const next =
          rest[Math.min(at.index, rest.length - 1)] ?? document.getElementById("next-skill");
        next?.focus();
      });
    },
    [],
  );

  function add(button: HTMLButtonElement) {
    const list = button.closest("ol");
    if (list) place.current = { list, index: [...list.querySelectorAll("button")].indexOf(button) };
    start(async () => {
      const failed = (description: string) => {
        place.current = undefined;
        toast({ title: `Could not add ${skill}`, description });
      };
      try {
        const result = await addProfileSkillAction(skill);
        if (!result.ok) return failed(result.error);
        toast({
          title: `${skill} added to your skills`,
          description: `${focus ? "It is no longer in your focus. " : ""}You can remove it on your Profile page.`,
        });
      } catch {
        failed("Try again.");
      }
    });
  }

  return (
    <Button loading={pending} onClick={(event) => add(event.currentTarget)} className="shrink-0">
      <span>
        Add<span className="sr-only"> {skill}</span> to profile
      </span>
    </Button>
  );
}
