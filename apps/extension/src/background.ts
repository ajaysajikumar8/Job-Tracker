import { sendClip } from "./api";
import type { Reply, Request } from "./messages";
import { createOutbox } from "./outbox";
import { loadOutbox, saveOutbox } from "./outbox-store";
import { loadSettings } from "./settings";

// The only sender (ADR 0007). The browser stops this worker whenever it is idle, so everything that
// must survive is in `storage.local`, and an alarm wakes it for the next attempt.

const ALARM = "outbox";

const outbox = createOutbox({
  load: loadOutbox,
  save: saveOutbox,
  // Read at send time, so pairing again fixes a waiting clip.
  send: async (payload) => {
    const { appUrl, code } = await loadSettings();
    return sendClip(appUrl, code, payload);
  },
  now: Date.now,
  wakeAt: async (at) => {
    if (at === null) await chrome.alarms.clear(ALARM);
    else await chrome.alarms.create(ALARM, { when: at });
  },
});

// Not awaited by the handlers: the outbox recovers before any change of theirs, and a new clip must be
// stored without waiting for the ones already due to be sent.
outbox.start().catch(console.error);

async function handle(request: Request): Promise<Reply> {
  if (request.type === "clip") return { ok: true, sent: await outbox.submit(request.payload) };
  if (request.type === "retry") return { ok: true, sent: await outbox.retry(request.id) };
  await outbox.discard(request.id);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((request: Request, sender, reply: (r: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(request).then(reply, (error) => {
    console.error(error);
    reply({ ok: false });
  });
  return true; // the reply comes later
});

chrome.alarms.onAlarm.addListener(() => {
  outbox.flush().catch(console.error);
});
// Only to be woken when the browser starts; the start above does the work.
chrome.runtime.onStartup.addListener(() => {});
