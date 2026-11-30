import type { RestoreState } from "./restore-state";

/** What the restore section shows while a restore is under way. */
export type RestoreView = RestoreState & {
  /** The server did not answer: the app is probably restarting to apply the restore. */
  reconnecting: boolean;
};

export const startView = (state: RestoreState): RestoreView => ({ ...state, reconnecting: false });

const isBusy = (view: RestoreView) => view.running || view.pending || view.reconnecting;

/**
 * One step of the status polling, kept apart from React so it can be tested. `result` is the
 * server's answer, or null when it could not be reached. The restart that applies a restore takes
 * the web server down for a moment, so an unreachable server is expected while a restore is under
 * way: keep waiting, and reload the page once the server answers again.
 */
export function nextView(
  view: RestoreView,
  result: RestoreState | null,
): { view: RestoreView; reload: boolean; keepPolling: boolean } {
  if (result === null) {
    return isBusy(view)
      ? { view: { ...view, reconnecting: true }, reload: false, keepPolling: true }
      : { view, reload: false, keepPolling: false };
  }
  if (result.running || result.pending) {
    return { view: startView(result), reload: false, keepPolling: true };
  }
  // It ended. A failure is shown; anything else means the restore was applied (the new server has
  // no restore task of its own), so the page reloads to show the restored data.
  if (isBusy(view) && result.failure === null) {
    return { view: startView(result), reload: true, keepPolling: false };
  }
  return { view: startView(result), reload: false, keepPolling: false };
}
