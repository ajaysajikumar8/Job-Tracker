# 7. Browser Extension: Plasmo Web Clipper (the LinkedIn referral bridge was dropped, see the 2026-12-01 amendment)

Date: 2026-10-30

## Status

Accepted (Phase 2). Revises the original ADR 0006 from commit `3de4acf` for a local, single-user backend.

Amended (2026-11-10): offline app handling, outbox, idempotent clips and error messages (amendment at the end).

Amended (2026-12-01): the LinkedIn referral bridge is dropped; the clipper is universal (second amendment at the end).

Amended (2026-12-02): clips go through `ingestToBacklog`; idempotency needs no `clip_id` column; permissions (third amendment at the end).

## Context

The extension has two jobs:

1. **Web Clipper:** the user clicks "Clip Job" on any page. The extension extracts title, organisation, URL and deadline from the DOM, the user reviews the fields, and the job is sent to the local app's Backlog.
2. **LinkedIn Referral Mapper:** when the user explicitly asks for referrals for a job, the extension runs one query using the user's already-active LinkedIn session.

The backend is now the user's own app on `localhost` (ADR 0002), not a hosted server with auth cookies.

## Decision

### Framework: Plasmo

- React + TypeScript, the same stack as `apps/web`.
- Handles Manifest V3 service workers and Chrome (primary) / Firefox (secondary) builds from one codebase, with HMR in development.
- Lives at `apps/extension` in the pnpm workspace (ADR 0003).

### Shared contract

- The clip payload is a Zod schema in `packages/shared`.
- The extension validates the payload before sending, and the Route Handler validates it again on arrival.
- This is the first real second consumer, so it is what creates `packages/shared`.

### Talking to the local app securely

Any website the user visits can send requests to `localhost`, so the local API is a real security boundary:
- **Pairing token:** the app generates a random token in settings. The user pastes it into the extension once. Every request carries it, and the app rejects requests without it.
- **Origin check:** the clip endpoint accepts only the extension's origin (`chrome-extension://<id>`). CORS is not opened to `*`. The request must be sent from the popup or service worker, because a content script's requests carry the web page's origin. Pin the extension ID with a manifest `key` so the allowed origin is stable across builds. Firefox gives each install a random `moz-extension://<uuid>` origin, so on Firefox the pairing token is the only gate.
- The endpoint only *creates* Backlog entries. It does not expose reads of profile or PII data.

### LinkedIn guardrails

- **Hard client-side rate limit:** at most 10 referral checks per rolling 24 hours, stored in `chrome.storage.local`. It is enforced before any request, and works offline.
- **LinkedIn session tokens never leave the browser.** Only the derived results (names, profile URLs) are sent to the local app.
- Referral checks run only on explicit user action, never in the background.

### Clip flow

```
User clicks "Clip Job"
  → content script reads the DOM (title, meta tags, visible-text heuristics)
  → popup shows extracted fields for review and correction
  → user confirms → POST http://localhost:<port>/api/clips  (pairing token)
  → app validates with the shared Zod schema → Backlog item through `ingestToBacklog` (ADR 0006 amendment, 2026-12-01)
```

## Consequences

- **Positive:** Covers every site the curated scrapers don't, with no server-side scraping.
- **Positive:** The pairing token and origin check keep a local API safe from arbitrary web pages.
- **Negative:** DOM heuristics are fragile across sites. Clips are "best effort" and always reviewed by the user.
- **Negative:** Using LinkedIn's internal endpoints may violate its terms. The rate limit reduces account risk but does not remove it. The feature stays explicit and opt-in.
- **Negative:** Plasmo adds its own build abstractions. Migrating to raw Manifest V3 is a known path if needed.

## Amendment (2026-11-10): the app may be offline; the extension queues and explains

**Problem.** The clip flow assumes the local app is running, but it is not always on (ADR 0003). The extension cannot write to the encrypted database file itself (ADR 0004, ADR 0009), so something local must be listening. The original flow only said a failed send keeps the draft, so a clip was lost if the popup or browser closed before a retry, and every failure looked the same.

**Decision.**
- **Outbox.** A confirmed clip is first stored in `chrome.storage.local` (the validated payload only, never page HTML). It is sent when the app is reachable and retried with backoff using `chrome.alarms`. The popup shows the pending count. A pending clip is never silently dropped.
- **Idempotency.** The payload carries a client-generated `clip_id`. `/api/clips` treats a repeat of a known `clip_id` as a success and creates nothing, so a retry after a lost response cannot create a duplicate.
- **Health check on popup open.** `GET /api/health` returns only `{ ok: true }` (no version, no counts), with a 3 s timeout. The popup shows a status dot before the user reviews fields. A refused connection and a timeout are both reported as "can't reach the app" because the browser reports them as the same generic `fetch` error.
- **Distinct failures:**

  | Result | Message | Retried? |
  |:---|:---|:---|
  | Unreachable / timeout | "Can't reach the app at `<url>`. Start it (`pnpm start` or `docker compose up`), then retry. Your clip is saved." | Yes, automatically |
  | 401 | Pairing token wrong or revoked: re-pair in the extension settings | No |
  | 403 | Origin not allowed: check the extension ID | No |
  | 422 | Clip failed validation, names the field | No, the user edits it |
  | 5xx | App error | Yes, with backoff |

  A non-retried clip stays in the outbox marked "needs attention" until the user fixes or discards it.
- **App-side counterpart.** The web app can be up while the worker is down, which leaves tasks queued with no explanation. The worker writes a heartbeat, and the UI shows a banner when it is stale (Phase 1 M3).

**Rejected.**
- *The app pulls pending clips from the extension at start-up:* a browser extension cannot be reached from the app without an inbound channel, which weakens the boundary above.
- *Native messaging to start the app:* needs an installed helper binary, which is out of proportion for this tool.

**Consequences.**
- **Positive:** clipping works while the app is off, and each failure tells the user what to do.
- **Negative:** pending clips live only in the browser profile and are not backed up.
- **Negative:** `/api/health` lets any web page detect that the app is running. It returns nothing else, and the Host-header proxy (ADR 0003) still applies.

## Amendment (2026-12-01): the LinkedIn referral bridge is dropped; the clipper is universal

**Problem.** The referral mapper (Context, point 2, and "LinkedIn guardrails") sends requests to LinkedIn's internal endpoints with the user's session. LinkedIn's terms ban automated access, and it detects this by behaviour (request volume, rhythm, calls the normal UI does not make that way), not by whether the caller is a script or an extension. The consequence is a ban of the user's personal LinkedIn account. The 10-per-24-hours limit lowers the odds and does not remove the risk, as the original Consequences already said. The tracker does not need the feature: referrals are not required to track an application.

**Decision.**
- **The referral mapper is not built.** Phase 2 milestone P2-M7 is dropped. The "LinkedIn guardrails" section and the `network_matches` field are history, not a plan. The extension has one job: the Web Clipper.
- **The clipper is universal.** One generic extractor (JSON-LD `JobPosting`, meta tags, visible-text heuristics) runs on any page the user clicks it on, through `activeTab`, with no site list and no `<all_urls>` host permission. Per-site extractors (Naukri, LinkedIn job pages, company pages, government sites) are optional additions, chosen from real use. A PDF in the browser's viewer has no DOM, so the clipper saves only its URL and title (reading it is Epic 5, Phase 3).
- **LinkedIn job pages stay clippable.** The clipper only reads the page the user is already viewing and makes no request of its own to LinkedIn, so it behaves like copy-paste.
- **If referrals are wanted later,** the low-risk shape is a link that opens LinkedIn's own people-search page (company and connection filters) in a new tab, with the user reading the results or clipping them. It makes no request of its own. That needs its own ADR.

**Rejected.**
- *Keep the bridge with the rate limit:* the limit does not remove the account risk, and the feature is optional.
- *Build the bridge but leave it off by default:* it still carries the maintenance cost of internal endpoints that LinkedIn can change without notice.

**Consequences.**
- **Positive:** no risk to the user's LinkedIn account. No session-token handling in the extension. A smaller extension and API.
- **Negative:** no automatic "who do I know at this company". The user looks this up on LinkedIn directly.
- **Follow-up (done 2026-12-01):** the PRD's referral engine, rate-limit text and `network_matches` field were removed.

## Amendment (2026-12-02): clips go through `ingestToBacklog`; permissions; no `clip_id` column

Decided 2026-12-02 in `docs/PHASE-2-PLAN.md` (P2-M5, P2-M6); to be built there, recorded here so the ADR does not mislead.

- **Clips create or update a Backlog item only through `ingestToBacklog`** (ADR 0006 amendment, 2026-12-01). The earlier line "a repeat of a known `clip_id` creates nothing" is replaced: a resend has the same normalised address and the same content hash, so `ingestToBacklog` returns `unchanged` (or `ignored` after a reject; after Accept the posting keeps the item's hash, so it is still `unchanged`). `clip_id` stays in the payload only as the extension's outbox key; there is no `clip_id` column.
- **Every ingest outcome is shown to the user** (`/api/clips` answers 200 with a status and reason, 422 for invalid): "already in your tracker", "updated your tracked job", "you rejected this earlier".
- **Permissions.** `activeTab` alone does not let the extension reach `http://localhost:<port>`, so a POST with a token header triggers a CORS preflight. The extension needs host permissions for `http://localhost/*` and `http://127.0.0.1/*`, plus `scripting` (the content script is injected, not declared, so it does not match every page), `storage` and `alarms` (the outbox retry). The app answers the preflight for the pinned extension origin only. A ts.net host stays an optional permission requested at runtime (ADR 0011). On Firefox host access must be granted by the user.
- **The pairing token** is stored as `clip_token_hash` (SHA-256), so the registry's secret-setting rule keeps it out of backups, and the post-restore notice tells the user to re-pair. When the passcode exists, `/api/clips` and `/api/health` are exempt from the session cookie and gated by the token only. There is no rate limit on bad tokens: a 256-bit token cannot be guessed.

## Amendment (2026-12-02, built): a clip brings back a rejected item; how the endpoint is gated

- **A clip of a rejected item restores it** (`restored`), replacing "or `ignored` after a reject" in the amendment above: clipping is an explicit "I want this". Scrapers still leave a rejected item rejected. Consequence: a clip waiting in the outbox brings the item back if the user rejected it meanwhile.
- **Gate.** `POST /api/clips` needs the extension's origin and the pairing token. The Chrome id is fixed by the public key in `packages/shared/src/extension.ts`, which goes into the manifest as `key`. Any `moz-extension://` origin is accepted, so on Firefox the token is the only gate. There is no `sec-fetch-site` check. The token is compared as SHA-256 digests in constant time, and the body is cut off at 256 KB while it is read.
- **`GET /api/health`** answers `{ ok: true }` to any caller; only the extension's origin gets a CORS header.

