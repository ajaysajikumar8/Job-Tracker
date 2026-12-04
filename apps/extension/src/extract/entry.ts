import type { BacklogCandidate } from "@jat/shared/clip";
import { extract } from "./extract";

// Injected into the page the user clicked on. A built script's own value is not returned to
// `executeScript`, so it leaves a function that a second call runs (ADR 0007).
declare global {
  var jobTrackerReadPage: () => BacklogCandidate;
}

globalThis.jobTrackerReadPage = () =>
  extract(document, Intl.DateTimeFormat().resolvedOptions().timeZone);
