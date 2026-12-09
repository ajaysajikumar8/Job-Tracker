"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ErrorState } from "../../../components/ui/data-states";

/** A failed read on a settings page, with a way to try again. */
export function LoadError({ children }: { children: ReactNode }) {
  const router = useRouter();
  return <ErrorState onRetry={() => router.refresh()}>{children}</ErrorState>;
}
