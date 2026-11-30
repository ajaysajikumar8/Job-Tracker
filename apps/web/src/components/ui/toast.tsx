"use client";

import { Toast } from "radix-ui";
import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";
import { CloseIcon } from "../icons";

type ToastInput = { title: string; description?: string };
type ToastItem = ToastInput & { id: number };

const ToastCtx = createContext<((toast: ToastInput) => void) | null>(null);

export function useToast() {
  const show = useContext(ToastCtx);
  if (!show) throw new Error("useToast must be used inside <ToastProvider>");
  return show;
}

/** Mount once in the root layout. Focus the viewport with F8. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const show = useCallback(
    (toast: ToastInput) => setItems((current) => [...current, { ...toast, id: nextId.current++ }]),
    [],
  );
  const remove = (id: number) => setItems((current) => current.filter((item) => item.id !== id));

  return (
    <ToastCtx.Provider value={show}>
      <Toast.Provider duration={6000} label="Notifications">
        {children}
        {items.map((item) => (
          <Toast.Root
            key={item.id}
            onOpenChange={(open) => !open && remove(item.id)}
            className="animate-rise flex items-start gap-3 border border-bg bg-ink py-3 pr-2 pl-4 text-bg shadow-pop"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Toast.Title className="text-table font-semibold">{item.title}</Toast.Title>
              {item.description && (
                <Toast.Description className="text-small opacity-85">
                  {item.description}
                </Toast.Description>
              )}
            </div>
            <Toast.Close
              aria-label="Dismiss"
              className="transition-ui grid size-9 shrink-0 cursor-pointer place-items-center rounded-sm hover:bg-bg/15"
            >
              <CloseIcon />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="fixed bottom-5 left-1/2 z-60 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 outline-none" />
      </Toast.Provider>
    </ToastCtx.Provider>
  );
}
