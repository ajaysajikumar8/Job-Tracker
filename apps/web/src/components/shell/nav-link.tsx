"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "../cn";

const navItemClass =
  "transition-ui flex min-h-11 items-center gap-3 rounded-nav px-2.5 py-2 text-body no-underline";

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  const current = href === "/" ? pathname === "/" : pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        navItemClass,
        current
          ? "bg-ink font-semibold text-bg"
          : "font-medium text-ink-2 hover:bg-surface-2 hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}
