"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "../cn";
import { Button } from "../ui/button";

/**
 * The sidebar's contents. From `md` up they are always shown. On a phone only the brand and a Menu
 * button are, so the page starts on the first screen; choosing a page closes the menu.
 */
export function SidebarMenu({ brand, children }: { brand: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the menu when the page changes.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <div className="flex items-center justify-between">
        {brand}
        <Button
          className="md:hidden"
          aria-expanded={open}
          aria-controls="sidebar-menu"
          onClick={() => setOpen(!open)}
        >
          {open ? "Close" : "Menu"}
        </Button>
      </div>
      <div
        id="sidebar-menu"
        className={cn("flex-col gap-0.5 md:flex md:flex-1", open ? "flex" : "hidden")}
      >
        {children}
      </div>
    </>
  );
}
