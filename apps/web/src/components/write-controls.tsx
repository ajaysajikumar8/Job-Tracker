import type { ReactNode } from "react";
import { isDemo } from "../demo";

/**
 * Wraps the controls that change data. In the public demo (ADR 0002) every button and field inside is
 * disabled; elsewhere the children render as they are. A `fieldset` does this with no client code.
 */
export function WriteControls({ children }: { children: ReactNode }) {
  if (!isDemo()) return children;
  return (
    <fieldset disabled title="Read-only demo" className="m-0 min-w-0 border-0 p-0">
      {children}
    </fieldset>
  );
}
