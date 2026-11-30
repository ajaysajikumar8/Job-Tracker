"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import { type ReactNode, useId } from "react";

type SwitchProps = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
};

/**
 * On and off differ by thumb position and the lime fill together (the fill alone is below 3:1
 * against white, docs/DESIGN.md). The whole row is the click target.
 */
export function Switch({ checked, onCheckedChange, disabled, children }: SwitchProps) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-body">
      <SwitchPrimitive.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className="transition-ui mt-0.5 h-6 w-11 shrink-0 cursor-pointer rounded-sm border-2 border-ink bg-surface data-[state=checked]:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <SwitchPrimitive.Thumb className="transition-ui block size-4 translate-x-0.5 rounded-sm bg-ink data-[state=checked]:translate-x-[1.375rem]" />
      </SwitchPrimitive.Root>
      <span>{children}</span>
    </label>
  );
}
