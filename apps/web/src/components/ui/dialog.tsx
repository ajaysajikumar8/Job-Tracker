"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { cn } from "../cn";
import { CloseIcon } from "../icons";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/** For a dialog opened by state, without a `DialogTrigger`: focus goes back to what opened it. */
export function useReturnFocus() {
  const opener = useRef<HTMLElement>(null);
  return {
    remember: (element: HTMLElement) => {
      opener.current = element;
    },
    onCloseAutoFocus: (event: Event) => {
      if (!opener.current?.isConnected) return;
      event.preventDefault();
      opener.current.focus();
    },
  };
}

type DialogContentProps = {
  title: string;
  description?: string;
  children?: ReactNode;
  /** Buttons row, right-aligned under the body. */
  footer?: ReactNode;
  className?: string;
  onCloseAutoFocus?: (event: Event) => void;
  onPointerDownOutside?: (event: Event) => void;
};

export function DialogContent({
  title,
  description,
  children,
  footer,
  className,
  onCloseAutoFocus,
  onPointerDownOutside,
}: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim" />
      <DialogPrimitive.Content
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={onPointerDownOutside}
        {...(description ? {} : { "aria-describedby": undefined })}
        className={cn(
          "animate-rise fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-dialog border border-ink bg-surface p-6 shadow-pop",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <DialogPrimitive.Title className="font-display text-title font-bold tracking-[-0.02em]">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label="Close"
            className="transition-ui -m-2 grid size-12 shrink-0 cursor-pointer place-items-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            <CloseIcon />
          </DialogPrimitive.Close>
        </div>
        {description && (
          <DialogPrimitive.Description className="text-body text-ink-2">
            {description}
          </DialogPrimitive.Description>
        )}
        {children}
        {footer && <div className="flex flex-wrap justify-end gap-3">{footer}</div>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
