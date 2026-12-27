import type { ReactNode } from "react";
import { loadBacklogCount } from "../../db/repositories/bound";
import {
  AboutIcon,
  BacklogIcon,
  DashboardIcon,
  GovernmentIcon,
  LearningIcon,
  PrivateIcon,
  ProfileIcon,
  SettingsIcon,
} from "../icons";
import { BootstrapBanner } from "./bootstrap-banner";
import { DemoBanner } from "./demo-banner";
import { NavLink } from "./nav-link";
import { SidebarMenu } from "./sidebar-menu";
import { ThemeToggle } from "./theme-toggle";
import { WorkerBanner } from "./worker-banner";

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pt-4 pb-1.5 font-mono text-label tracking-widest text-ink-3 uppercase">
      {children}
    </div>
  );
}

/** The Backlog entry, with how many items wait. The link works even when the count cannot be read. */
async function BacklogLink() {
  let waiting = 0;
  try {
    waiting = await loadBacklogCount();
  } catch {}
  return (
    <NavLink href="/backlog">
      <BacklogIcon />
      Backlog
      {waiting > 0 && (
        <span className="ml-auto rounded-chip bg-surface-2 px-1.5 font-mono text-caption font-semibold text-ink tabular-nums">
          {waiting}
          <span className="sr-only"> waiting</span>
        </span>
      )}
    </NavLink>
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
      <aside className="sticky top-0 z-30 flex max-h-dvh w-full shrink-0 flex-col gap-0.5 overflow-y-auto border-b border-line bg-surface px-3.5 py-2 md:h-screen md:w-58 md:border-r md:border-b-0 md:py-5">
        <SidebarMenu
          brand={
            <div className="flex items-center gap-2.5 px-2.5 md:pb-4">
              <span
                aria-hidden="true"
                className="grid size-6 place-items-center rounded-nav bg-ink dark:bg-accent"
              >
                <span className="size-2 bg-accent dark:bg-on-accent" />
              </span>
              <span className="font-display text-brand font-extrabold tracking-[-0.02em]">
                Job Tracker
              </span>
            </div>
          }
        >
          <nav aria-label="Primary" className="flex flex-col gap-0.5">
            <Section>Overview</Section>
            <NavLink href="/dashboard">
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
            <Section>Intake</Section>
            <BacklogLink />
            <Section>Study</Section>
            <NavLink href="/learn">
              <LearningIcon />
              Learn
            </NavLink>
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
            <NavLink href="/about">
              <AboutIcon />
              About
            </NavLink>
            <ThemeToggle />
          </div>
        </SidebarMenu>
      </aside>
      <main id="main" className="min-w-0 flex-1 px-4 pt-7 pb-12 md:px-10">
        <DemoBanner />
        <BootstrapBanner />
        <WorkerBanner />
        {children}
      </main>
    </div>
  );
}
