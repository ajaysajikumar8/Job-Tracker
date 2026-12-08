# 15. Passcode: Environment-Only, Required Off Localhost, Separate From the Clip Token

Date: 2026-12-07

## Status

Proposed (2026-12-07). Closes decision D13 of `docs/PHASE-2-PLAN.md` once accepted. It settles three things the earlier documents left open and builds on the design in the ADR 0003 amendment of 2026-11-24 and ADR 0011 stage 2. Nothing is built by this ADR.

## Context

The passcode has been "designed, deferred" since 2026-11-24, and the documents disagree about it:

- ADR 0003 (2026-11-24 amendment) says it is set only through `PASSCODE_HASH` in the environment, and that Settings shows On or Off, never a form, because the app never writes env files (ADR 0009).
- ADR 0009's first-run screen, and the PRD's first-run line, say the screen "offers an optional passcode". The built welcome page has no such step.
- ADR 0007 says the clip endpoints are exempt from the session cookie once a passcode exists, but not how the token and the passcode relate.
- Four UI Route Handlers (recovery key, backup download, restore upload, restore status) have comments that say a passcode gate joins them later.

With the servers bound to `127.0.0.1`, a passcode protects nothing. It matters only when something else can reach the app: ADR 0011 stage 2 (a phone over Tailscale), a LAN or a VPS.

## Decision

1. **The passcode is set outside the app.** `pnpm passcode` prints a scrypt hash for `PASSCODE_HASH`, which goes in `.env.local` (or the host's secrets), as `pnpm keygen` does for the recovery key. Settings shows On or Off and the steps. There is no "set passcode" form and no first-run passcode step. The first-run "optional passcode" line is withdrawn.
2. **Build it at ADR 0011 stage 2, before any use off localhost, and not earlier.** Without `PASSCODE_HASH`, `ALLOWED_HOSTS` is ignored and the Host allow-list stays as it is today. With it, `ALLOWED_HOSTS` may name the tailnet host.
3. **What it gates.** Every page, Server Action and Route Handler, in `proxy.ts`, through a signed httpOnly session cookie (key derived from `RECOVERY_KEY` with HKDF; `Secure` set from configuration, not from the request, because TLS ends at `tailscale serve`). The four UI Route Handlers above also check the session themselves, so removing the proxy would not expose a backup or the recovery key. The login page is open, and failed attempts are rate-limited in memory per process.
4. **The clip token is separate.** `POST /api/clips` and `GET /api/health` are not behind the cookie, because an extension holds no cookie session. They stay gated by the pairing token, the extension's origin and their create-only behaviour. The token is not derived from the passcode, and changing or removing the passcode neither revokes nor renews it (Settings → Browser clipper does that).
5. **It is access control, not encryption.** The data stays encrypted by the recovery key. A forgotten passcode loses nothing: replace the hash in the env file and restart. `PASSCODE_HASH` is never stored in the database or in a backup.

## Alternatives rejected

- **A passcode form in Settings or at first run.** It would have the app write a secret, which ADR 0009 forbids, and a hash saved in the database would travel in backups and be read by a restore on another machine.
- **Building it now.** It protects nothing on `127.0.0.1` and adds a login to every use.
- **Putting the clip endpoints behind the cookie, or deriving the token from the passcode.** The extension cannot hold a cookie, and tying the two would let a passcode change silently break the clipper.

## Consequences

- **Positive:** one design for the passcode, the first-run screen, the clip endpoints and the gated handlers. No schema change.
- **Negative:** setting it means editing a file and restarting. The rate limit lives in memory, so a restart resets it, which is acceptable for one user. A hosted multi-user setup would need a real limiter, and ADR 0002 rules that out.
- **When accepted, update:** an amendment to ADR 0009 (first-run step withdrawn), the PRD first-run and restore lines, `docs/PHASE-3-PLAN.md`'s stage list, and the "passcode" lines in the README and `MEMORY.md`. Code comments in the four handlers already point at the gate.
- **Security:** the passcode never replaces the localhost bind, the Host allow-list or Tailscale. Public exposure (Funnel, an open port) stays forbidden (ADR 0011).
