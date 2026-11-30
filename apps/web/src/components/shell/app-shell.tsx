import type { ReactNode } from "react";

import {
  BacklogIcon,
  DashboardIcon,
  GovernmentIcon,
  LearningIcon,
  PrivateIcon,
  ProfileIcon,
  SettingsIcon,
} from "../icons";
import { DemoBanner } from "./demo-banner";
import { NavLink, NavSoon } from "./nav-link";
import { ThemeToggle } from "./theme-toggle";
import { WorkerBanner } from "./worker-banner";

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pt-4 pb-1.5 font-mono text-label tracking-widest text-ink-3 uppercase">
      {children}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-ink focus:px-4 focus:py-2 focus:text-bg"
      >
        Skip to content
      </a>
      <aside className="flex w-full shrink-0 flex-col gap-0.5 border-b border-line bg-surface px-3.5 py-5 md:sticky md:top-0 md:h-screen md:w-58 md:overflow-y-auto md:border-r md:border-b-0">
        <div className="flex items-center gap-2.5 px-2.5 pb-4">
          <span aria-hidden="true" className="grid size-6 place-items-center rounded-nav bg-ink">
            <span className="size-2 bg-accent" />
          </span>
          <span className="font-display text-brand font-extrabold tracking-[-0.02em]">
            Job Tracker
          </span>
        </div>
        <nav aria-label="Primary" className="flex flex-col gap-0.5">
          <Section>Overview</Section>
          <NavLink href="/">
            <DashboardIcon />
            Dashboard
          </NavLink>
          <Section>Tracks</Section>
          <NavLink href="/government">
            <GovernmentIcon />
            Government
          </NavLink>
          <NavLink href="/private">
            <PrivateIcon />
            Private / IT
          </NavLink>
          <Section>Coming soon</Section>
          <NavSoon icon={<BacklogIcon />}>Backlog</NavSoon>
          <NavSoon icon={<LearningIcon />}>Learning</NavSoon>
        </nav>
        <div className="mt-auto flex flex-col gap-3 border-t border-line pt-3">
          <NavLink href="/profile">
            <ProfileIcon />
            Profile
          </NavLink>
          <NavLink href="/settings">
            <SettingsIcon />
            Settings
          </NavLink>
          <ThemeToggle />
        </div>
      </aside>
      <main id="main" className="min-w-0 flex-1 px-4 pt-7 pb-12 md:px-10">
        <DemoBanner />
        <WorkerBanner />
        {children}
      </main>
    </div>
  );
}
