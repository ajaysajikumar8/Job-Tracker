"use client";

import { Command } from "cmdk";
import { Popover } from "radix-ui";
import { useState } from "react";
import { cn } from "../cn";
import { CheckIcon, ChevronIcon } from "../icons";
import { controlClass, useFieldProps } from "./field";
import type { Option } from "./select";

type ComboboxProps = {
  options: Option[];
  value?: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Shows an "Add …" row for text that matches nothing. The caller creates the item. */
  onCreate?: (label: string) => void;
};

/** Searchable list for long option sets (organisations, skills, categories). */
export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  onCreate,
}: ComboboxProps) {
  const field = useFieldProps();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((option) => option.value === value);
  const trimmed = query.trim();
  const canCreate =
    onCreate && trimmed && !options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase());

  function close() {
    setOpen(false);
    setQuery("");
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Popover.Trigger
        {...field}
        role="combobox"
        aria-expanded={open}
        className={cn(
          controlClass,
          "flex cursor-pointer items-center justify-between gap-2 text-left",
          !selected && "text-ink-3",
        )}
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <ChevronIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={4}
          align="start"
          className="z-50 w-(--radix-popover-trigger-width) min-w-56 overflow-hidden rounded-sm border border-ink bg-surface shadow-pop"
        >
          <Command>
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="min-h-11 w-full border-b border-ink bg-transparent px-3 text-table outline-none placeholder:text-ink-3"
            />
            <Command.List className="max-h-64 overflow-y-auto p-1">
              {!canCreate && (
                <Command.Empty className="px-3 py-3 text-small text-ink-2">
                  {emptyText}
                </Command.Empty>
              )}
              {options.map((option) => (
                <Command.Item
                  key={option.value}
                  value={option.label}
                  onSelect={() => {
                    onValueChange(option.value);
                    close();
                  }}
                  className="flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-sm px-3 text-table data-[selected=true]:bg-surface-2"
                >
                  {option.label}
                  {option.value === value && <CheckIcon />}
                </Command.Item>
              ))}
              {canCreate && (
                <Command.Item
                  value={`__create__ ${trimmed}`}
                  forceMount
                  onSelect={() => {
                    onCreate(trimmed);
                    close();
                  }}
                  className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm border-t border-line px-3 text-table font-semibold data-[selected=true]:bg-surface-2"
                >
                  Add “{trimmed}”
                </Command.Item>
              )}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
