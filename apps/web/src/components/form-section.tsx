import type { ReactNode } from "react";

/** A titled block of a long form: heading and hint on the left, fields on the right. */
export function FormSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4 border-t border-ink py-6 md:grid-cols-[13rem_1fr] md:gap-8">
      <div>
        <h2 className="font-display text-brand font-bold tracking-[-0.02em]">{title}</h2>
        <p className="mt-1 text-small text-ink-2">{hint}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}
