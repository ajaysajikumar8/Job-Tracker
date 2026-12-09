import type { ReactNode } from "react";
import { NavLink } from "../../../components/shell/nav-link";

const GROUPS = [
  {
    label: "Data",
    links: [
      { href: "/settings/backups", name: "Backups" },
      { href: "/settings/restore", name: "Restore" },
      { href: "/settings/recovery-key", name: "Recovery key" },
    ],
  },
  {
    label: "Connections",
    links: [
      { href: "/settings/ai", name: "AI" },
      { href: "/settings/scraper", name: "Job scraper" },
      { href: "/settings/clipper", name: "Browser clipper" },
    ],
  },
];

/** One page per setting. The nav is a column on a wide screen and wraps into rows on a narrow one. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 md:flex-row md:gap-10">
      <nav
        aria-label="Settings"
        className="flex shrink-0 flex-col gap-4 border-b border-line pb-4 md:sticky md:top-7 md:w-52 md:self-start md:border-r md:border-b-0 md:pr-4 md:pb-0"
      >
        {GROUPS.map((group) => (
          <div key={group.label} className="flex flex-col gap-1">
            <div className="px-2.5 font-mono text-label tracking-widest text-ink-3 uppercase">
              {group.label}
            </div>
            <div className="flex flex-wrap gap-1 md:flex-col md:gap-0.5">
              {group.links.map((link) => (
                <NavLink key={link.href} href={link.href} variant="sub">
                  {link.name}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="min-w-0 max-w-2xl flex-1">{children}</div>
    </div>
  );
}
