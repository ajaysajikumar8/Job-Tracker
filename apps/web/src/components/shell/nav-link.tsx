"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "../cn";

const navItemClass =
  "transition-ui flex min-h-11 items-center gap-3 px-2.5 py-2 text-body no-underline";

const mainClass = (current: boolean) =>
  cn(
    "rounded-nav",
    current
      ? "bg-ink font-semibold text-bg"
      : "font-medium text-ink-2 hover:bg-surface-2 hover:text-ink",
  );

// The marker is a bottom edge where the links wrap into rows, and a left edge beside the content.
const subClass = (current: boolean) =>
  cn(
    "rounded-sm border-b-2 md:border-b-0 md:border-l-2",
    current
      ? "border-accent bg-surface-2 font-semibold text-ink"
      : "border-transparent font-medium text-ink-2 hover:bg-surface-2 hover:text-ink",
  );

/** `sub` is the quieter second-level nav: a tint and a lime marker instead of the solid pill. */
export function NavLink({
  href,
  children,
  variant = "main",
}: {
  href: string;
  children: ReactNode;
  variant?: "main" | "sub";
}) {
  const pathname = usePathname();
  const current = href === "/" ? pathname === "/" : pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(navItemClass, variant === "sub" ? subClass(current) : mainClass(current))}
    >
      {children}
    </Link>
  );
}
