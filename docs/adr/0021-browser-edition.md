# 21. A Browser Edition Beside the Full App

Date: 2026-12-29

## Status

Accepted (2026-12-29). Stage 1 is built. It supersedes parts of ADR 0002 (point 4, and the rejected interactive demo) and ADR 0011 (the rejected offline PWA with sync). The self-hosted app is unchanged and still follows both.

## Context

ADR 0002 left real users as developers, and gave demo visitors nothing to try. The user wants a try-it demo and use on phone and desktop by ordinary people, without a server that receives or stores their data.

## Decision

1. **Two editions, built one at a time.** Full is the self-hosted app (an installer may follow, ADR 0020). Lite is a tracker only, in the browser, at `/app` on the hosted site. They keep separate data.
2. **Lite keeps everything on the device,** as one value in IndexedDB changed inside one transaction, so two tabs cannot overwrite each other. No account, no server code, no database. `/app` is "not found" in a local install.
3. **Fields:** organisation, role, sector, link, last date, follow-up date, notes, stage and history. Never category, date of birth or ID numbers; the record schema refuses unknown fields.
4. **Not encrypted on the device,** and the page says so. A key stored beside the data would protect little.
5. **Export is encrypted:** a random 32-byte key made on the first export, HKDF-SHA256 to AES-256-GCM through WebCrypto, in a versioned JSON file. It is not the backup format of ADR 0008 and not the full app's recovery key.
6. **Each record has an ID, an updated time and, once deleted, a marker without contents.** Import merges record by record (the newer change wins, except that the stage has its own time so a later text edit cannot undo a move; history is combined; sample jobs are never taken) or replaces everything. Drive sync will reuse this.
7. **Nothing leaves the page:** a Content-Security-Policy limits connections to this site, visit analytics is not loaded with it, and search text stays out of the address. The policy allows inline scripts, which Next needs, so it is a safeguard and not proof.
8. **Offline and installable:** a manifest and a small hand-written service worker. No new dependency.

## Open before Drive sync (Stage 2)

- Replace and "Delete my data" leave no deletion markers, so another device would bring the old records back. Decide what each means across devices.

## Amendment 2026-12-29: Lite is the web version, not only a trial

- The landing page leads with it, and states its limits there.
- Damaged saved data can be downloaded (unencrypted) and then deleted. Data from a newer version is told apart and left alone.
- Closing the form with typed text asks first.
- A reminder shows when entries were never exported, or changed and not exported for a week. The stored state gained `lastExportAt`.
- A privacy note is in "Your data".
- **Stored format rule:** the state is strict, so once `/app` is live, every added or changed field must raise `version`. Otherwise an older copy of the page would call good data damaged and offer to delete it.

## Amendment 2026-12-29: after testing

- **Merge is per field** (replaces the merge rule in point 6). Each field has its own time, so a stage move or "Done" no longer erases text typed on another device, and edits to different fields are both kept.
- **A deletion wins over any edit**, so that merge order cannot change the result. Only "Replace everything" brings a job back: it marks each job restored, which beats deletions made before it, on every device it is merged with.
- Clocks are still trusted for two edits of the same field. Import warns when a file has times in the future.
- An export counts as a backup only once the user says the file and key are saved. The reminder follows a change counter, not clocks.
- **Offline:** the service worker takes a new page only when it and every file it names arrive within 4 seconds, and otherwise serves the last complete copy, also for 4xx and 5xx replies.
- The 5,000 limit counts applications, not deletion markers. Damaged data can keep the records that still read.

## Stages

1. Try-it demo and local use (built).
2. Google Drive sync, `drive.file` scope, one file per device. Starts with a spike. Only on demand.
3. Public launch: own domain, privacy policy, brand verification.
4. Desktop installer for Full (ADR 0020).

## Consequences

- A second, smaller UI to maintain: stage rules and date helpers are shared, the screens are not.
- Data belongs to one web address. Moving the site to a new domain leaves it behind unless people export first, so the domain should be chosen before real use is invited.
- Clearing browser data deletes it. Safari may delete it after 7 days without use unless the app is on the Home Screen.
- A script injected into the page could read everything.
- Publishing the app does not by itself settle the author's duties under the DPDP Act. Not checked against the official text.

## Alternatives Considered

| Option | Why not |
|:---|:---|
| Tailscale to the laptop (ADR 0011) | Still the way to use the full app from a phone, but it helps only the person running it. |
| A separate Vite app | Better isolation, but the shared UI components would be copied or moved. |
| Hosted accounts | Means holding other people's data (ADR 0002). |
