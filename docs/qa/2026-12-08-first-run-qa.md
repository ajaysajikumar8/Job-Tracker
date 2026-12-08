# QA report: first-run and full-app pass (2026-12-08)

Branch `feat/phase-3-syllabus`, uncommitted working tree, production build.

## Verdict

**Usable for daily use. No blockers.** The core flows work from an empty install: profile, jobs, eligibility, stages, Backlog, study plan, backup, restore and local AI. Fix the two major items first, because one shows a wrong verdict and the other throws away typing.

| Severity | Count |
|:---|:---|
| Blocker | 0 |
| Major | 2 |
| Minor | 17 |
| Cosmetic | grouped at the end |

**Baseline:** typecheck and lint clean; 1,451 app, 96 extension and 15 browser tests pass; build succeeds.

**Method:** headless Google Chrome on throwaway installs with their own data folders and keys. Claude in Chrome was not connected, so nothing was checked in your own browser window. One first-time-user pass, plus two Opus testers (forms, eligibility and Learn; Backlog, backup, Settings, security and demo mode). Your `data/` folder was not used. `pnpm build` did replace `apps/web/.next` and `apps/extension/dist`.

## Major

### M1. Your eligibility override is ignored by the Government table and its filter

**Fixed after this pass:** `listJobs` now returns the override when there is one, with a test. Not re-checked in the browser.
1. Open a government job that shows Eligible. Set an override to Ineligible with a reason.
2. Open the Government tab.

**Actual:** the job page says "Ineligible, your override". The table still says **Eligible**, and the Ineligible filter hides the job. The reverse (override to Eligible) fails the same way. The dashboard's "Best match" does respect the override.
**Where:** `listJobs` in `apps/web/src/db/repositories/jobs.ts` selects only `eligibilityStatus`; `dashboard.ts` already uses `coalesce(override, status)`. Reproduced twice, independently.

### M2. Leaving the job form discards everything, without warning
**Fixed after this pass, except Back:** the form now asks before a link, Cancel, a reload or a closed tab loses unsaved input (`e2e/leave-guard.spec.ts`). The browser's Back button still discards it silently, because the App Router cannot stop it. All 16 browser tests pass, which also re-checks the build with the M1 fix (no browser test targets the override itself).
1. Add a government job. Fill several sections.
2. Click any sidebar link, then Back.

**Actual:** an empty form. The government form has nine sections, mostly copied by hand from a notification.

## Minor (most likely to be hit first)

| # | Where | What happens |
|:--|:---|:---|
| 1 | Backlog, bulk Accept | A clip with no sector shows the raw validator text `Invalid option: expected one of "GOVERNMENT"\|"PRIVATE"`. Clips from pages without structured data never have a sector. |
| 2 | Backlog review | Accept an item, press Back: a bare white "404 This page could not be found". There is no custom not-found page, and it ignores the dark theme. |
| 3 | Skill pickers (seen on Profile) | The list closes after every Enter. Typing the next skill straight away goes nowhere and it is lost. |
| 4 | Backlog, Private tables | With 16 items on a desktop window the page scrolls into about 500 px of blank space. Likely cause: `sr-only` spans escape a scroll wrapper that lacks `relative` (`backlog-table.tsx`, `jobs-table.tsx`). This may also be the Private-page sideways scroll noted in `MEMORY.md`. |
| 5 | Job page, Learn | Long text without spaces (a tracking link in a description, a Drive link in topic notes) widens the whole page. |
| 6 | Government table | A job whose closing time passed this morning still says "today" and is missing from the Closed filter (`jobs/table.ts` ignores the time). |
| 7 | Edit job | After moving the last date, the "move the age cutoff too?" question sits far down the form and Save works without answering. The job page then shows a verdict on the old date with no warning there. The dashboard does warn. |
| 8 | Forms | Wrong messages: a too-long title says "Enter the job title"; too many vacancies says "Enter a whole number"; a focus skill over 60 characters says "Too big: expected string to have <=60 characters". |
| 9 | Dashboard | A failed automatic backup is not shown while there are no jobs, even if the Backlog has items. |
| 10 | Settings, AI | An Ollama address without `/v1` makes Test connection say the models are not installed. |
| 11 | Worker | A crashed worker stops the whole app. The "worker isn't running" banner appears only for a frozen one, so the README troubleshooting row is wrong. |
| 12 | Private tab, AI off | The Fit column (all "—") and the AI hint still show; the README says none of this appears. |
| 13 | After a profile edit | Verdicts stay old for a few seconds with no "rechecking" hint. |
| 14 | Learn | "Add" is offered on a level-8 topic and refused only after you type and submit. |
| 15 | Timezones | If the server and browser timezones differ, days-in-stage can show "-1 d" and React reports hydration errors. Not an issue on one laptop; it will be for Docker (UTC) or phone access. |
| 16 | `/api/restore/upload` | An oversized chunked upload returns 413 but logs an uncaught exception. The app's own button does not send requests that way; the server kept running. |
| 17 | Local security | The recovery-key and restore routes accept a request with no `Sec-Fetch-Site` header even with a foreign `Origin`. No browser exploit was found. |

**Security note:** with no passcode, any program or other user account on this computer can read the recovery key from `127.0.0.1`. This is the known gap behind ADR 0015 (still Proposed).

## First-time user friction (product, not bugs)

- The eligibility verdict, the main thing you want to know, is at the bottom of the job page.
- The profile cannot be saved without date of birth, category and domicile, even if you only track private jobs.
- The empty dashboard says to add your profile, but the only button adds a job.
- Dates appear three ways: `2026-12-09` in tables, `9 Dec` on Learn, and a locale format in history, Profile and Settings. This computer's locale is `en_US`, so 8 December shows as `12/8/2026`, month first.
- With AI off, the post-mortem suggests only skills the app already knows, so "GraphQL" in a note was not offered.

## Cosmetic

- "Choose why it was closed" stays red after you choose a reason.
- Submitting an empty job form focuses Job title and skips Organisation.
- Government and Private tabs have no page title of their own.
- The restore file picker looks like plain text.
- "4 NODES" on Learn; "1 could not be accepted as they are"; "Link to the notification" and "Work model" fit only one sector each.
- Recruiter contact accepts any text although the hint says email or phone (it is never turned into a link).
- A stale second tab shows "0 items rejected" or an untitled "no longer in the Backlog".
- The duplicates screen shows the same source label for http and https copies of a page.
- An empty restore file marks the recovery-key field as wrong.
- The live seat sum silently skips an invalid box until you submit.
- Model-name fields have no length limit; an Ollama address with a password is shown in plain text.
- Narrow screens: the menu fills the first screen (the app is desktop-first).

## What held up

- No console errors or server 500s in normal use (see minor 15 and cosmetic notes for the edge cases).
- Age rules including 29 February birthdays and category relaxation; seat-sum check.
- Stage lifecycle, post-mortem, focus skills, reopen, apply again.
- Study plan: depth limit, move, delete, revise, undo, dashboard reminder.
- Clip API: pairing, origin, size and URL checks; HTML and script text is escaped.
- Backup and restore round trip with identical data; wrong key and damaged files change nothing; restore from first run.
- Local AI with Ollama: connection test, skill reading, fit score.
- Demo mode refused every write that was tried.

## Not tested

- **Upgrading your real database.** `MEMORY.md` records it as three migrations behind this branch (`0005` to `0007`). Take a backup before the first start; the app also makes its own pre-migrate copy.
- The browser extension on real job sites (still your pending manual test).
- A live scraper run, and any real cloud AI provider.
- Follow-up reminders that need days to pass (unit tests only).
- Large volumes (hundreds of jobs or topics), screen readers, other browsers.

## Suggested order of fixes

As suggested on the day of the pass. Items 1 and 3 are since done (see Major).

1. M1: use the override in `listJobs` (small, with a test).
2. Minor 1, 2 and 8: plain-language messages and a styled not-found page.
3. M2: an unsaved-changes warning on the job form.
4. Minor 4 and 5: two small CSS fixes.
5. Minor 9: show the backup failure on the empty dashboard.
