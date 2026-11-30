import type { ReactNode } from "react";

type PageHeaderProps = {
  label: string;
  title: string;
  description?: string;
  /** The primary action, shown on the right. */
  action?: ReactNode;
};

export function PageHeader({ label, title, description, action }: PageHeaderProps) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="font-mono text-label tracking-widest text-ink-3 uppercase">{label}</div>
        <h1 className="mt-1.5 font-display text-display font-extrabold tracking-[-0.03em]">
          {title}
        </h1>
        {description && <p className="mt-2 text-body text-ink-2">{description}</p>}
      </div>
      {action}
    </header>
  );
}
