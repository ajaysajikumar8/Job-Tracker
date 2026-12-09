"use client";

import { DropdownMenu } from "radix-ui";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
} from "react";
import { cn } from "../cn";

const TriggerContext = createContext<RefObject<HTMLButtonElement | null> | null>(null);

type MenuProps = {
  /** The button that opens the menu (rendered as-is, so it keeps its own styling). */
  trigger: ReactElement;
  align?: "start" | "end";
  children: ReactNode;
};

export function Menu({ trigger, align = "end", children }: MenuProps) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild ref={opener}>
        {trigger}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          className="animate-rise z-50 min-w-44 rounded-sm border border-ink bg-surface p-1 shadow-pop"
        >
          <TriggerContext.Provider value={opener}>{children}</TriggerContext.Provider>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

type MenuItemProps = {
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  /** Gets the menu's trigger, so a dialog opened from here can return focus to it. */
  onSelect: (opener: HTMLElement) => void;
  "aria-label"?: string;
};

export function MenuItem({ children, disabled, danger, onSelect, ...props }: MenuItemProps) {
  const opener = useContext(TriggerContext);
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={() => opener?.current && onSelect(opener.current)}
      className={cn(
        "flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-table font-semibold outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-surface-2",
        danger && "text-bad data-[highlighted]:bg-bad-bg",
      )}
      {...props}
    >
      {children}
    </DropdownMenu.Item>
  );
}

export const MenuSeparator = () => <DropdownMenu.Separator className="my-1 h-px bg-line" />;
