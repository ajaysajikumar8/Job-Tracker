# Product Requirements Document (PRD): Automated Job Discovery & Application Tracking System

## 0. Product Context

- **What it is:** A local-first, single-user tool for tracking government and private job applications, checking eligibility, and planning preparation. It runs on the user's own machine, and personal data never leaves it by default.
- **Who it's for:** The author first. Anyone else can self-host it from the public GitHub repository.
- **AI:** Optional. It runs on the user's local model (Ollama) or the user's own API key. Every feature works without AI through manual entry.
- **Public demo:** Read-only, with fake data and hand-written sample skills and fit scores (no AI is run). It exists for showcase purposes only.
- **Browser edition:** A smaller tracker at `/app` on the hosted site, used mostly on phones. Data stays on the visitor's device. See ADR `0021-browser-edition.md`.
- **Out of scope:** Hosted multi-user accounts, payments, and storing anyone else's data.

See ADR `0002-product-direction.md`.

## 1. Epic & Scope Breakdown

### Epic 1: Multi-Source Data Ingestion & Duplication Triage

Jobs enter the tracker three ways (see ADR `0006-data-ingestion.md`):

- **Manual Entry (Phase 1):**
  - A job form, with an optional "paste job description" field that AI can pre-fill when enabled.

- **Curated Scraper Adapters (Phase 2, automated):**
  - A vetted set of aggregator sites (e.g., FreeJobAlert, SarkariResult), each with a custom adapter.
  - Runs on a daily schedule on the user's own machine. Each installation scrapes only for itself.
  - With one source, its keywords and run state are settings; a `scraper_sources` table waits for a second source (ADR 0014).
  - New sites are added through GitHub issues and pull requests.

- **Web Clipper (Phase 2, client-side):**
  - For any other site (Naukri, LinkedIn job pages, company career pages), the browser extension clips the current page into the local app.

- **The "Backlog / Triage" Queue:**
  - All scraped and clipped jobs land in a "Backlog" queue before entering the main tracker. The queue is its own list, not a stage of the tracker: an item has no application, reminders or AI work until the user accepts it. Rejected items are remembered so a source does not suggest them again.

- **Duplicate Resolution:**
  - Scraping multiple aggregators causes duplicates. A "Duplicate Check" action groups likely duplicates for manual review: reject one, keep both, or update the tracked job's dates and vacancies from the new notice. It matches on title and organisation, without AI (embedding matching was dropped on 2026-12-02).

### Epic 2: Eligibility, Fit, and Preparedness Engine
- **Government Job Eligibility Validator:**
  - Implement hard-filter validation rules (degree, age, category) using manually onboarded user data.
- **Private Job Semantic Fit Matching:**
  - Compare job descriptions against the structured user profile and unstructured uploaded resume.
- **The Preparedness Score (Public Sector Focus):**
  - The system calculates a "Preparedness Score" (e.g., 65% Ready) by cross-referencing the specific exam syllabus required for the government job against the user's actual progress inside the Interactive LMS (Epic 6). It is half coverage and half revision confidence, and both are shown (ADR `0019-preparedness-score.md`).

### Epic 3: Focused Micro Upskilling & Post-Mortem Feedback
- **Iterative, Foundation-Based Upskilling:** 
  - The system analyzes shortlisted private jobs and identifies the most demanded missing skills, suggesting the next highest-ROI skill based on what the user *already knows*.
- **Interview Post-Mortem Feedback Loop:**
  - When a job is moved to the `REJECTED` stage, the user is prompted to log a brief post-mortem (e.g., "Failed System Design round", "Weak in React Hooks").
  - This failure data is instantly fed back into the learning engine, dynamically reprioritizing the user's focus skills and syllabus tracker to ensure they learn from direct failures.

### Epic 4: Centralized Command Center & Notification Engine
- **Unified Summary Dashboard:**
  - A clean landing page displaying high-level stats, the top 3 most urgent approaching deadlines, and the highest "Preparedness Score" or "Fit Score" job available right now.
- **Sector-Specific Tabs:**
  - **Government/Public Tab:** Dedicated interface for hard-filters, Vacancies, Preparedness Scores, Category quotas, and exam dates.
  - **Private/IT Tab:** Dedicated interface for semantic fit scores, required tech stacks, and recruiter links.
- **Proactive Notification Engine:**
  - A low-friction alert system that shows on the dashboard when an application deadline is 24 hours away or a Spaced Repetition revision is due (reminders are derived when the page loads; push notifications come later, see `docs/PHASE-3-PLAN.md`).
  - Phase 1: in-app reminders on the dashboard. Later: browser/extension notifications, plus an optional email digest through the user's own SMTP settings.
- **Follow-up Reminders (private jobs):**
  - Follow-up only makes sense once a person has engaged. An application in `ASSESSMENT` or `INTERVIEW`, or in `APPLIED` with a recruiter contact on it, with no activity for a set number of days shows "No reply from <organisation> in N days. Follow up?" on the dashboard. Defaults: 7 days after applying, 5 days after an assessment or interview, editable in settings. Activity is the latest of the last stage change and `last_contact_at`.
  - A cold `APPLIED` application (no recruiter contact) never gets a follow-up reminder: silence from a large company is the normal outcome. The table shows "days since applied" instead.
  - Housekeeping: cold `APPLIED` applications with no response for 45 days (editable) appear in one quiet, grouped line, "N applications with no response. Close them?". The app only suggests, never closes anything itself.
  - "Followed up" sets `last_contact_at` and restarts the clock. The user can also snooze to a chosen date, stored in `next_action_due`, which overrides the default threshold for that application.
  - The application keeps an optional recruiter name and contact (email or profile link), so the reminder links straight to who to message.
  - After repeated follow-ups with no reply, the reminder suggests closing the application as `REJECTED` with reason `no_response`. Closing is reversible: "Reopen" returns the application to a stage the user picks (for example `INTERVIEW` when a recruiter calls back weeks later), clears the reason, and `StageHistory` keeps the full trail.
  - Reminders are derived from current data when the dashboard loads. Nothing is sent to the recruiter and no background process is needed. Government applications are excluded (exam and result dates, no recruiter to chase). Out of scope: sending email, reading the user's inbox to detect replies, AI-drafted messages (possible later in Phase 2).

### Epic 5: Vacancy Extraction
- **Vacancy Tracking:**
  - Accurately extract the exact number of vacancies/openings from notifications (especially for government roles), including category-wise breakdowns if available.
  - First version (decided 2026-12-07): the category breakdown is typed by hand and checked against the total. Automatic extraction from PDFs waits for real sample notifications.

### Epic 6: Interactive LMS, Revision Tracking ("Rewatches")
- **Native Curriculum Engine (Starter Templates):**
  - A native library of high-level starter templates (e.g., GATE CS Basics, Core Frontend) to get users moving quickly.
- **Deep Customization (Build-from-Scratch):**
  - Users have full micro-level CRUD capabilities to generate, edit, and inject their own granular syllabus nodes.
- **Interactive Progress Tracking & Checklists:**
  - Checklist interfaces mapping visual progress, always with the numbers shown (no decorative gamification).
- **Spaced Repetition & Revision Tracking ("Rewatch" System):**
  - Concept-based revision tracking counters prioritizing mastery.
  - Users can increment the revision counter for a single sub-topic or cascade the count across entire subjects.

### Epic 7: Hybrid User Onboarding & Profile Generation
- **Manual Core Intake (Guaranteed Accuracy):**
  - Deliberately require manual input for critical structured data: Demographics (DOB, Category, Domicile), Top Skills, Years of Experience, and CTC.
- **Contextual Resume Upload:**
  - Allow users to upload their master resume (PDF/Docx) as a rich text corpus to provide extra context to the Semantic Fit Engine for private jobs.

### Epic 8: Browser Extension Ecosystem
- **Universal Job Web Clipper (On-the-fly Ingestion):**
  - Manually trigger the extension to parse the DOM of any career page and send the job to the Backlog.
- **Not built: LinkedIn referral engine (dropped 2026-12-01).** It needed requests to LinkedIn's internal endpoints with the user's session, which risks a ban of the user's personal account. The extension is a clipper only. See the ADR 0007 amendment of 2026-12-01.

---

## 2. Non-Functional Requirements (NFRs)
- **Data Security & Privacy:** The application ingests highly sensitive Personal Identifiable Information (PII), including exact DOB, caste/category, current salary (CTC), and full resumes.
  - All personal data is stored locally. The database is encrypted at rest.
  - PII is never sent to a cloud AI provider unless the user explicitly allows it in settings.
  - The extension never reads or stores LinkedIn session data. It reads only the page the user is viewing, when the user clicks it.
  - The local API used by the extension requires a pairing token.
  - A local install listens on localhost only and rejects unknown `Host` headers (the public demo is exempt, since it holds only fake data). Using it from another device on a network is an explicit opt-in that requires the passcode (ADR `0003-application-architecture.md`).
  - Uploaded files (resumes) are stored inside the encrypted database (ADR `0004-data-storage.md`).
- **Backup & Portability:** The user can export everything as one encrypted file and restore it on any installation (see ADR `0008-backup-and-restore.md`).
  - Backups are encrypted with the user's recovery key. The key is never stored inside the backup.
  - API keys, the extension pairing token and the passcode are not exported.
  - Restore validates the file first, backs up the current data, and never leaves a half-restored database.
- **Local-First & Single-User:** One profile per installation. No accounts, no hosted backend. The full system runs with one command (`pnpm dev`, or optionally one Docker image).
- **AI Is Optional:** Every feature remains usable with AI disabled. AI work runs in the background and never blocks the UI.
- **Public Demo:** Read-only, fake seeded data with hand-written sample skills and scores, zero live AI calls. Real data entry and uploads are disabled.
- **Desktop-First Form Factor:** Given the complexity of high-density data tables, dual-sector views, syllabus trees, and the mandatory browser extension, Phase 1 & 2 of this MVP are explicitly constrained to a **Desktop-First** experience. Mobile responsiveness is de-prioritized to prevent development bloat. The browser edition (ADR 0021) is the exception: it is mobile-first.

---

## 3. Edge Cases & Scope Refinements
- **Data Freshness and Corrigendums:** Government jobs frequently issue "corrigendums" extending deadlines. The system must support updating existing job entities.
- **Geographic & Domicile Constraints:** Validated as a hard filter using manual intake data.
- **Quota & Category Processing:** Public sector eligibility relies heavily on reservation categories, which change the age limit and the cut-offs. The user enters each job's final age limit per category or flag as the notification prints it; the engine picks the highest limit that applies to the profile and never calculates relaxations itself (ADR `0010-eligibility-rule-model.md`).

---

## 4. High-Priority User Stories & Acceptance Criteria

### Feature 1: The Triage Backlog & Duplicate Check
**User Story:** As a job seeker, I want automated scraped jobs and my manually clipped jobs to go into a review queue first, so I can merge duplicates and verify the data before it clutters my main tracker.

### Feature 2: Interview Post-Mortem & Adaptive Learning
**User Story:** As a candidate who just failed an interview, I want to log the reason for my rejection so the learning engine can immediately adapt my syllabus to fix my weak points before my next interview.

**Acceptance Criteria:**
- Moving a job to `REJECTED` asks for a reason (`rejected`, `no_response`, `withdrawn`). Only `rejected` triggers the mandatory or optional "Post-Mortem" input field; a company that never replied has no failure to learn from.
- Extracted keywords from the post-mortem (e.g., "Dynamic Programming") are confirmed by the user and then reprioritise their focus skills (Phase 2). Once the LMS exists (Phase 3), the same skills highlight matching nodes in the roadmap, or propose a new node that the user confirms. Nothing is added silently.

### Feature 3: Browser Extension (Universal Job Clipper)
**User Story:** As a job seeker, I want an extension that clips a job from any page I am viewing, shows me the extracted fields to correct, and sends it to my local Backlog, even if the app is off at that moment.

### Feature 4: Encrypted Backup & Restore
**User Story:** As a user whose data lives only on my machine, I want to export everything to one file and restore it on a new machine, so a lost disk or a bad upgrade does not erase my job search.

**Acceptance Criteria:**
- Settings → Backups has "Back up everything" and shows the last backup date. The dashboard reminds the user if there is no backup, or the last one is over 30 days old.
- The export is a single `.zip` that cannot be read without the recovery key. It never contains the recovery key.
- Restore works on first run (empty install) and from Settings (replacing existing data).
- Restore asks for the recovery key. A wrong key or a damaged file is rejected with a clear message, and nothing changes.
- A backup made by a newer app version is rejected. A backup from an older version is migrated forward.
- Before replacing existing data, the app saves a pre-restore backup.
- After restore, the user is told to re-enter the API key, re-pair the extension, and set a passcode if wanted.
- Export and restore are disabled in the public demo.

---

## 5. Data Contract (Core Entities & Schema)

Single-user installation: there is exactly one profile, so entities do not carry `user_id` (see ADR `0004-data-storage.md`).

### Entity: `UserProfile` (single row)
- `manual_demographics` (Object: DOB, category, flags, domicile region), `manual_professional_data` (Object: qualifications with level, discipline, status and completion date; skills; years of experience; CTC), `resume_corpus_text` (String), `resume_file_id` (reference to `File`), `focus_skills` (List of Strings, chosen on a post-mortem)
- Category, flags, region, level and discipline are keys into the lookup tables below (ADR `0010-eligibility-rule-model.md`).

### Entity: `JobPosting`
- `job_id` (UUID), `source_url_or_ref` (String), `source_type` (Enum: `MANUAL`, `SCRAPER`, `CLIPPER`), `sector_type` (Enum)
- `organization`, `title`, `work_model`, `deadline_on` (Date, `YYYY-MM-DD`, indexed), `deadline_time` (optional `HH:mm`, local time; empty means end of day), `other_dates` (list of `{label, on}`, for example the exam date), `reposted_from_job_id` (optional, the earlier posting this one reposts)
- `vacancies` (Integer), `vacancy_breakdown` (optional object: seats per category key, entered by hand)
- `syllabus_root_id` (optional, the syllabus this job is prepared against), `preparedness_score` (Float, unused: the score is counted when read, ADR `0019-preparedness-score.md`)
- `eligibility_criteria` (Object, versioned: age limits per category or flag, cutoff date, accepted qualifications, domicile, manual checks), `extracted_skills` (List of Strings)
- `embedding` (Vector), `embedding_model` (String)
- `content_hash` (optional, set for jobs that came from a source: detects a changed notification)
- Edits to a posting (for example a corrigendum extending the deadline) keep the previous values in `JobPostingHistory`.

### Entity: `BacklogItem`
- `source_type` (Enum: `SCRAPER`, `CLIPPER`), `source_url` (unique, normalised), `content_hash`, `status` (Enum: `pending`, `rejected`), `candidate` (Object: the job fields the source found, any of them optional; dropped when rejected)
- Accept creates the posting and its application and removes the item. Reject keeps the item as a tombstone.

### Entity: `ApplicationTracker`
- `application_id`, `job_id` (unique: one application per posting; re-applying creates a new posting linked by `reposted_from_job_id`)
- `eligibility_status`, `ineligibility_reason`, the full eligibility result with `engine_version` and evaluation time, an optional user override with a note, `fit_score`
- Every stage change writes a `StageHistory` row.
- `lifecycle_stage` (Enum): `DISCOVERED`, `APPLIED`, `ASSESSMENT`, `INTERVIEW`, `OFFER`, `REJECTED`. (`BACKLOG` exists in the stored list but is not used: waiting items live in `BacklogItem`.)
- `rejection_reason` (Enum, set on `REJECTED`): `rejected`, `no_response`, `withdrawn`
- `post_mortem_notes` (Text): Logged failure reasons.
- `last_contact_at` (DateTime): last time the user followed up. Starts the follow-up clock together with the last stage change.
- `next_action_due` (Date, `YYYY-MM-DD`, optional): user-chosen snooze or "remind me on" date. When set, it replaces the default follow-up threshold for this application.
- `recruiter_name`, `recruiter_contact` (Text, optional)

### Entity: `SyllabusNode` (ADR `0016-syllabus-data-model.md`)
- `parent_id` (optional, another node; a root is a subject), `position`, `title`, `notes`, `template_key` (optional)
- Progress lives on leaves only: `done`, `revision_count`, `due_on` (Date). Parent figures are counted when read, never stored. The schedule is ADR `0017-revision-schedule.md`.

### Entity: `RevisionLog`
- What each topic held before a revision (`entries`), the node it was done on, `undone_at`. Only used to undo the latest revision.

### Entity: `Task` (background work queue)
- `task_id`, `type`, `payload` (Object), `status`, `attempts`, `last_error`, `run_after` (DateTime)

### Supporting entities
- `File`: uploaded resumes and PDFs stored as BLOBs (`kind`, `mime`, `size`, `sha256`, `content`), capped at 10 MB.
- Lookup tables `ref_categories`, `ref_regions`, `ref_qualification_levels`, `ref_disciplines`: seeded from files shipped with the app, plus user-added rows. Each row has a text `key`.
- `Setting`: key/value settings, including AI overrides.
- `ReminderDismissal`: which derived reminders the user has dismissed.
- `JobPostingHistory` and `StageHistory`: audit rows described above.

### AI Provenance (on every AI-generated value)
- `provider`, `model`, `prompt_version`, `generated_at`

---

## 6. Proposed Phased Rollout (MVP Strategy)
- **Phase 1 (The Core Tracker MVP):** Epics 2, 4, & 7.
  - Manual job entry, the Summary Dashboard and Sector Tabs.
  - Manual onboarding and resume upload.
  - A first-run screen: confirm the recovery key is saved outside the machine, optionally set a passcode, or restore from a backup.
  - Encrypted backup and restore (Feature 4). Phase 1, because a local-only app has no other safety net.
  - The rule-based eligibility engine.
  - Optional AI (resume parsing, fit scoring).
  - The read-only public demo.
  - Desktop-First NFRs.
  - Vacancy counts are typed by hand in Phase 1; automatic extraction (Epic 5) is Phase 3.
  - Preparedness Scores depend on the LMS and arrive in Phase 3.
- **Phase 2 (The Discovery Pipeline & Backlog):** Epics 1, 3, & 8.
  - Curated scraper adapters (in the Node worker, ADR 0014).
  - The Web Clipper extension, with a pairing token and an offline outbox.
  - The Backlog triage queue and duplicate check.
  - Foundation-based upskilling with Post-Mortems.
- **Phase 3 (The LMS Ecosystem & Preparedness):** Epics 5 & 6.
  - Vacancy extraction from notification PDFs.
  - Native starter templates and the Spaced Repetition tracking system.
  - Preparedness Scores.
