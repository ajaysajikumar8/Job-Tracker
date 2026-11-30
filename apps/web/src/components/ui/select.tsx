"use client";

import { Select as SelectPrimitive } from "radix-ui";
import { cn } from "../cn";
import { CheckIcon, ChevronIcon } from "../icons";
import { controlClass, useFieldProps } from "./field";

export type Option = { value: string; label: string };

type SelectProps = {
  options: Option[];
  value?: string;
  onValueChange?: (value: string) => void;
  /** Submits with a native form. */
  name?: string;
  placeholder?: string;
  disabled?: boolean;
};

/** For short lists. Use `Combobox` when the list is long or searchable. */
export function Select({
  options,
  value,
  onValueChange,
  name,
  placeholder = "Select…",
  disabled,
}: SelectProps) {
  const field = useFieldProps();
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      name={name}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        {...field}
        className={cn(
          controlClass,
          "flex cursor-pointer items-center justify-between gap-2 text-left data-[placeholder]:text-ink-3",
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronIcon />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-72 w-(--radix-select-trigger-width) min-w-40 overflow-hidden rounded-sm border border-ink bg-surface shadow-pop"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-sm px-3 text-table outline-none data-[highlighted]:bg-surface-2"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <CheckIcon />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
