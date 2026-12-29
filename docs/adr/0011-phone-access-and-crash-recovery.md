# 11. Phone Access and Crash Recovery: Scheduled Backups, Tailscale to the Laptop, VPS Deferred

Date: 2026-12-01

## Status

Accepted (2026-12-01) for stages 1 and 2. Stage 3 is deferred and needs its own ADR if it is ever triggered. Refines the "Public hosting is a separate decision" paragraph of ADR 0003 (2026-11-24 amendment) and builds on ADR 0008 (backup) and ADR 0009 (recovery key). It does not change ADR 0002: the product stays single-user and local-first.

## Context

New requirement: the user wants to use the tracker from a phone (view **and** edit), and wants the data to survive a laptop crash or loss. Constraints:

- No always-on hardware (no home server, no Raspberry Pi). A VPS is possible but costs money.
- The database holds DOB, category, CTC and resumes, so it must not end up on a public URL or with a third party in readable form.
- SQLite is one encrypted file with one writer (ADR 0004). There is no sync layer, and building one is out of scope.

This is two needs, not one:

| Need | Requires |
|:---|:---|
| **A. Survive a crash** | A copy of the data somewhere other than the laptop. |
| **B. Use it from a phone** | Something running the app that the phone can reach. |

Google Drive (or any synced folder) can serve A. It cannot serve B, and it cannot hold the **live** database: WAL files, file locking and sync conflicts corrupt a SQLite file in a synced folder, and a phone cannot run the app from a file.

## Decision

Three stages. Stages 1 and 2 are accepted. Stage 3 is a later option, not a plan.

**Scheduling.** None of the stages is part of the planned phases (Phase 2 and Phase 3). All planned work is built first. Stage 2 (Tailscale) is taken up near the end, and stage 1 (scheduled backups) comes last, each as a separate piece of work with its own plan. The numbers name the stages; they are not the build order. The only thing this ADR asks of the planned phases is the three no-regret constraints at the end of this section, so that nothing has to be reworked later. Until stage 1 exists, the manual "Back up everything" (ADR 0008) is the only crash protection. The user has accepted that risk.

### Stage 1: scheduled encrypted backups into a synced folder (need A)

- The worker writes the existing ADR 0008 encrypted ZIP on a schedule (default weekly) into a folder named by an optional `BACKUP_DIR` environment variable. Unset means off. The variable is host-specific, so it is not exported in backups (like the passcode hash). Keep the newest N files (default 8) and delete older ones only in that folder, matching the app's own filename pattern.
- Uses the existing backup code path. No new format. The backup is encrypted with the recovery key and the key is never in the folder, so the sync provider holds ciphertext plus the plaintext manifest (versions and row counts, no personal data, ADR 0008).
- Getting the folder off the machine is the user's job, not the app's. The app has no Google OAuth and no cloud SDK. Google has no official Drive client for Linux, so use `rclone` (scheduled sync), Syncthing, or any folder-sync tool.
- Failure (folder missing, disk full, write error) shows on the dashboard like the existing "no recent backup" reminder, and last backup date stays accurate. A silent failure is the main risk of automatic backup, so this is part of the stage, not a nice-to-have.
- Recovery on a new machine: install, set `RECOVERY_KEY` from the password manager, restore the newest ZIP (ADR 0008).

### Stage 2: phone reaches the laptop over Tailscale (need B, while the laptop is on)

- The laptop runs the app, the worker and Tailscale. The phone runs the Tailscale app and opens `https://<machine>.<tailnet>.ts.net`. It works from any network, with no router setup, no domain and no DNS.
- **Exposure:** `tailscale serve` (tailnet-only) proxies HTTPS to `127.0.0.1`, so the app **stays bound to localhost** and is never exposed on the LAN. **Tailscale Funnel (public internet) must not be used.** The README says so.
- **Passcode becomes mandatory for any non-localhost use.** Build the design already settled in the ADR 0003 amendment (`PASSCODE_HASH`, scrypt, signed httpOnly cookie, in-memory rate limit). `ALLOWED_HOSTS` is honoured only when a passcode is set, and the tailnet name goes in it. Tailscale is the network lock; the passcode is the second lock, because anyone who gets into the tailnet account would otherwise reach everything.
- **Cookies:** TLS ends at `tailscale serve`, so the app sees plain HTTP from localhost. The `Secure` cookie flag must come from configuration (set when `ALLOWED_HOSTS` is in use), not from the request protocol.
- **Always-on on the laptop:** the user installs a systemd user unit that runs the launcher at login (the README documents it; the app never installs it, like ADR 0009's rule for env files). Keeping the laptop awake (lid close, sleep) is a user power setting, documented but not automated. A sleeping laptop is unreachable, and a sleeping laptop cannot be woken from the internet.
- **User setup:** two-factor authentication on the account used to sign in to Tailscale.
- **Mobile UI:** a small mobile subset, not the whole app: dashboard reminders, application list, quick-add, status and stage edits. Dense tables and the syllabus views stay desktop-only. Every data view still has loading, empty and error states. This changes the PRD's "Desktop-First Form Factor" NFR, which stays unchanged until stage 2 is taken up, near the end of the planned work.
- **Adding jobs from the phone:** the extension does not run on mobile Chrome. A PWA manifest with a Web Share Target (share a job link into the app) is a possible follow-up, not part of this decision.

### Stage 3 (deferred): always-on VPS

Triggered only if "the laptop is asleep or dead" actually blocks the user more than occasionally. If so, it needs its own ADR. Constraints already decided, so that stages 1 and 2 do not box it in:

- **One source of truth.** The VPS runs the same Docker image and the laptop becomes only a browser. The laptop and VPS never both run the app on real data, because there is no sync. Moving is a backup restore.
- **No domain, no public exposure.** Tailscale on the VPS gives the same `ts.net` name and certificate. A public domain is rejected below.
- **Sizing:** about 1 GB RAM for web plus worker, about 2 GB once the Phase 2 Python scrapers and Playwright run there.
- **Region:** pick an India region first. Some government sites block or throttle foreign or datacenter IPs, so test the scraper adapters from the VPS early.
- **AI:** Ollama does not fit a small VPS, so AI is `none`, BYOK (with the PII guard), or Ollama on the laptop over Tailscale when it is on.
- **Key and PII:** the recovery key sits in the host's environment (ADR 0004 consequence), so encryption at rest does not protect against a compromised host. This is the real cost of stage 3.

### No-regret constraints on Phase 2 work

These cost almost nothing now and avoid a rewrite in stage 3:

1. The extension's API base URL is configurable, not hardcoded to `localhost` (the pairing token stays; ADR 0007). A ts.net host needs a host permission, so request it at runtime as an optional permission, not at install.
2. The Python ingest service reads all configuration (paths, URLs, the key) from environment variables, runs headless, and can be added to the Docker image.
3. No code builds absolute URLs from a hardcoded `localhost` (for example reminder links).

## Alternatives Considered

| Option | Why not |
|:---|:---|
| Live database in Google Drive or another synced folder | Corrupts the SQLite file (WAL, locking, conflicts). A backup target only. |
| Vercel or Turso as the primary store for real data | Serverless cannot run the worker or hold the encrypted file (ADR 0003). Puts DOB, category, CTC and resumes with a third party. |
| Two-way sync between replicas (Turso embedded replicas, cr-sqlite, offline PWA) | Conflict handling, and it fights the "encrypted file, key on the user's machine" model. Far more machinery than one user needs. |
| Public HTTPS with a bought domain (Cloudflare Tunnel, a reverse proxy, Tailscale Funnel) | Needs a domain and DNS, and puts a login page for highly personal data on the internet. A private network gives the same reach with a much smaller attack surface. |
| Plain LAN access (no Tailscale) | Only works at home. |
| Buy a Raspberry Pi or run a home server | No hardware today. Same software as the VPS path, so it stays an option under stage 3. |
| VPS now | Costs money and moves the PII off the laptop before the user knows whether they need it. Stage 2 tests the need for free. |

## Consequences

- **Positive:** Crash protection and phone control with no new hardware and no recurring cost. Stage 2 is mostly the already-designed passcode plus documentation and a mobile subset.
- **Positive:** One database, one writer, no sync. Moving to a VPS later is a restore.
- **Negative:** Phone access depends on the laptop being on, awake and online. Phone edits are impossible when it is off.
- **Negative:** Tailscale is a third-party dependency. Traffic is end-to-end encrypted between devices and Tailscale sees connection metadata, but a compromised Tailscale account grants network reach. The passcode and two-factor authentication mitigate this.
- **Negative:** A weekly backup means up to a week of lost edits after a crash. Acceptable at single-user scale. The schedule is the lever.
- **Negative:** A mobile subset adds UI to maintain, and the PRD's desktop-first NFR changes.
- **Security:** Never expose the app publicly. Passcode before any non-localhost use. Backups are ciphertext. The recovery key stays out of the backup folder and out of `BACKUP_DIR`.
- **Scalability:** One user and one SQLite writer is unchanged. Nothing here needs a database change.

## Open Questions

Resolve in a short spike before building stage 2:

1. Does `tailscale serve` preserve the `Host` header, and what does Next.js 16 do with `X-Forwarded-Host` for the Server Actions origin check? `serverActions.allowedOrigins` may be needed.
2. Does the Plasmo extension's optional host permission work cleanly for a user-specific `ts.net` domain on Chrome and Firefox? *(2026-12-03: "Plasmo" is now a plain Vite build, ADR 0007; the question stands.)*
3. Which backup retention count and schedule feel right in practice (weekly and 8 are starting values).

## Amendment (2026-12-05): stage 1 built, ahead of the other planned work

Pulled forward under decision D13 of `docs/PHASE-2-PLAN.md`: real data now exists. Stage 1 above stands, with these details settled:

- **The folder.** `BACKUP_DIR` is an existing folder given as an absolute path. The app never creates it. It is refused when it lies inside the data folder, or contains the data or project folder (which holds `.env.local`). A bad value is a failed backup shown in the app, not a start-up error.
- **Names.** Scheduled files are `auto-<time>.zip`, and only those are pruned. This replaces "matching the app's own filename pattern": a manual backup copied into the folder must not be deleted.
- **Schedule.** Catch-up, not a clock time: the worker asks at start and then hourly. A backup is due 7 days after a success, a day after a failure, and at once for a new folder. An install with no profile, job or backlog item writes none, so a new computer pointed at an old folder cannot push good backups out. It is its own task type, `backup_scheduled`.
- **Constants.** Weekly, newest 8, no settings. This answers Open Question 3 until use says otherwise.
- **State.** The last outcome is the setting `scheduled_backup`, which is install-specific and never exported. The dashboard warns while the last attempt failed, and its "last backup" date counts scheduled successes. The web app never reads the folder, since a network mount can hang.
- **Limits.** The app knows what it wrote, not whether it was copied anywhere. Files removed from the folder are not noticed. A backup is still built in memory.

## Amendment 2026-12-29: browser edition

The rejection of an offline PWA still holds for the full app's database. ADR 0021 adds a separate browser edition with its own small store, and sync for that edition only.
