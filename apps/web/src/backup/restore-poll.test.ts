import { describe, expect, it } from "vitest";
import { nextView, type RestoreView, startView } from "./restore-poll";
import type { RestoreState } from "./restore-state";

const state = (patch: Partial<RestoreState> = {}): RestoreState => ({
  running: false,
  pending: false,
  stalled: false,
  failure: null,
  ...patch,
});
const view = (patch: Partial<RestoreView> = {}): RestoreView => ({
  ...startView(state()),
  ...patch,
});

describe("nextView", () => {
  it("keeps polling while the restore runs or waits for the restart", () => {
    for (const patch of [{ running: true }, { pending: true }]) {
      const step = nextView(view({ running: true }), state(patch));
      expect(step).toMatchObject({ reload: false, keepPolling: true });
      expect(step.view).toMatchObject({ ...patch, reconnecting: false });
    }
  });

  it("carries the stalled hint through", () => {
    expect(
      nextView(view({ running: true }), state({ running: true, stalled: true })).view.stalled,
    ).toBe(true);
  });

  it("treats an unreachable server as a restart in progress, and keeps waiting", () => {
    for (const before of [
      view({ running: true }),
      view({ pending: true }),
      view({ reconnecting: true }),
    ]) {
      const step = nextView(before, null);
      expect(step).toMatchObject({ reload: false, keepPolling: true });
      expect(step.view.reconnecting).toBe(true);
    }
  });

  it("reloads once the server answers again after a restart, with the restore no longer pending", () => {
    expect(nextView(view({ reconnecting: true }), state())).toMatchObject({
      reload: true,
      keepPolling: false,
    });
    expect(nextView(view({ running: true }), state())).toMatchObject({
      reload: true,
      keepPolling: false,
    });
  });

  it("shows a failure and stops, without reloading", () => {
    const step = nextView(
      view({ running: true }),
      state({ failure: "The recovery key does not open this backup." }),
    );
    expect(step).toMatchObject({ reload: false, keepPolling: false });
    expect(step.view.failure).toBe("The recovery key does not open this backup.");
  });

  it("clears the reconnecting notice when the server is back and still restoring", () => {
    const step = nextView(view({ reconnecting: true }), state({ running: true }));
    expect(step.view.reconnecting).toBe(false);
    expect(step.keepPolling).toBe(true);
  });

  it("does nothing for an idle page, whether or not the server answers", () => {
    expect(nextView(view(), null)).toEqual({ view: view(), reload: false, keepPolling: false });
    expect(nextView(view(), state())).toMatchObject({ reload: false, keepPolling: false });
  });
});
