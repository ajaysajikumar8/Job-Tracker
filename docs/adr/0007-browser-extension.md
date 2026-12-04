# 7. Browser Extension: Plasmo Web Clipper (the LinkedIn referral bridge was dropped, see the 2026-12-01 amendment)

Date: 2026-10-30

## Status

Accepted (Phase 2). Revises the original ADR 0006 from commit `3de4acf` for a local, single-user backend.

Amended (2026-11-10): offline app handling, outbox, idempotent clips and error messages (amendment at the end).

Amended (2026-12-01): the LinkedIn referral bridge is dropped; the clipper is universal (second amendment at the end).

Amended (2026-12-02): clips go through `ingestToBacklog`; idempotency needs no `clip_id` column; permissions (third amendment at the end).

Amended (2026-12-02, built): a clip brings back a rejected item; how the endpoint is gated (fourth amendment).

Amended (2026-12-03): built with plain Vite instead of Plasmo; send path, extraction and Firefox (fifth amendment at the end).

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

## Amendment (2026-12-03): plain Vite instead of Plasmo

Accepted by the user on 2026-12-03, with Firefox as a trial only and fonts from the `@fontsource` packages.

**Problem.** The "Framework: Plasmo" section no longer holds. Plasmo's last release and last commit on its main branch are 0.90.5 of 2025-05-17, and an issue asking whether it is still maintained has been open since 2026-02-07. It builds with Parcel 2.9.3 and pins its own TypeScript. Installed in a scratch folder it brought 520 packages, and pnpm 10 blocked 6 install scripts, 4 of them outside this repository's allow-list.

**Decision.**
- **No extension framework.** A hand-written `manifest.json` (Manifest V3), built with Vite. Vite is already in the lockfile through Vitest. The extension is one popup, one options page, one background worker and one injected script.
- **New dependencies:** `vite` (made direct), `@vitejs/plugin-react`, `@types/chrome`, `happy-dom`, and the three `@fontsource` font packages.
- **Fallback: WXT** (0.21.5, active). In the same experiment it did out of the box three things plain Vite needs a workaround for: reading the TS-source `@jat/shared` in its config, returning a value from an injected script, and generating the Firefox manifest. It adds about 110 packages and is still 0.x. Both use Vite and plain TypeScript entry files, so moving later is cheap.
- **Rejected:** *CRXJS* (a Vite plugin centred on Chrome; Firefox undocumented). *Plasmo* (above).

**Design.**
- **Only the background worker sends.** The popup closes when it loses focus, so it puts the clip in the outbox, messages the worker and shows the result from storage changes. It saves the draft on every change.
- **Outbox entry:** `clip_id`, payload, state (`pending`, `sending`, `attention`), attempts, next try, last error. A confirmed clip is sent at once; `chrome.alarms` only drives backoff (30 seconds doubling to 30 minutes). An entry left in `sending` by a stopped worker goes back to `pending`. Delivered entries are removed. `unchanged` on a second or later attempt means "delivered", not "already in your tracker".
- **Retries.** Unreachable and 5xx are retried. 401, 403, 413 and 422 need the user. A demo's 403 ("Not available in the demo.") gets its own message, not the origin message.
- **Connection test without a new endpoint:** `POST /api/clips` with `{}`. The server checks origin, then token, then body, so 422 means paired, 401 a wrong code and 403 a wrong origin, and nothing is stored. A server test pins that order. `/api/health` stays the status dot.
- **Token** in `storage.local`, never `sync`. The injected script never touches storage.
- **Extraction** is a self-contained script without Zod (Zod made it about 85 KB in the experiment, against under 1 KB). It is injected with `executeScript({ files })` and then called with `executeScript({ func })`, because a built bundle's own value is not returned. Fields are cut to the shared limits, which `@jat/shared/clip` exports as constants.
- **Restricted pages** (browser pages, the web store, the PDF viewer): if injection fails, clip `tab.url` and `tab.title`. A job form embedded from another site is not readable; the popup suggests opening it in its own tab.
- **`@jat/shared` stays out of the Vite config** (loading TypeScript source there needs an option Vite is removing). A test asserts the manifest `key` equals `EXTENSION_PUBLIC_KEY`.
- **Styles.** `globals.css` cannot be imported (Tailwind and `next/font`), so the raw design tokens move to a plain CSS file both apps import, and the extension declares its own fonts.

**Firefox.** MDN says `background.service_worker` is not supported, so the manifest declares both `scripts` and `service_worker`; it needs a fixed `gecko.id` and `data_collection_permissions`; host patterns carry no port. Since Firefox 127 host access is granted at install and can be revoked (replacing "must be granted by the user" above). An unpacked add-on lasts only until Firefox restarts; keeping it needs Mozilla's unlisted signing or a developer edition. Open: Firefox sent `Origin: null` for such requests in 2021 (bug 1685570, fixed in Firefox 87/88). What current builds send is untested, and the server refuses a null origin.

**Consequences.**
- **Positive:** few new packages, no framework conventions, nothing abandoned underneath.
- **Negative:** no hot reload of the extension and no generated manifests; both are written by hand.

