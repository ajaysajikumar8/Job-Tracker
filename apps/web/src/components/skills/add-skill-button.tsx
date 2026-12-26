"use client";

import { useLayoutEffect, useRef, useTransition } from "react";
import { addProfileSkillAction } from "../../app/(app)/profile/actions";
import { Button } from "../ui/button";
import { useToast } from "../ui/toast";

type Options = {
  /** The skill is on the focus list, which adding it also takes it off. */
  focus?: boolean;
  /** Takes keyboard focus when no button is left in the list. Needs `tabIndex={-1}`. */
  fallbackId: string;
};

/**
 * Adds a skill to the profile and says so in a toast. The button that called `add` sits in a list
 * and is gone once the skill is added, so keyboard focus moves to the one that takes its place.
 */
export function useAddProfileSkill(skill: string, { focus = false, fallbackId }: Options) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const place = useRef<{ list: Element; index: number }>(undefined);

  useLayoutEffect(
    () => () => {
      const at = place.current;
      if (!at) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const rest = at.list.isConnected ? at.list.querySelectorAll("button") : [];
        const next =
          rest[Math.min(at.index, rest.length - 1)] ?? document.getElementById(fallbackId);
        next?.focus();
      });
    },
    [fallbackId],
  );

  function add(button: HTMLButtonElement) {
    const list = button.closest("ol, ul");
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

  return { pending, add };
}

export function AddSkillButton({ skill, focus = false }: { skill: string; focus?: boolean }) {
  const { pending, add } = useAddProfileSkill(skill, { focus, fallbackId: "next-skill" });
  return (
    <Button loading={pending} onClick={(event) => add(event.currentTarget)} className="shrink-0">
      <span>
        Add<span className="sr-only"> {skill}</span> to profile
      </span>
    </Button>
  );
}
