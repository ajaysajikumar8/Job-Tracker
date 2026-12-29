import { emptyState } from "./records";
import { type LocalState, readState, salvage, stateSchema, UnreadableStateError } from "./schema";

// One value in IndexedDB. Each change reads and writes it inside one transaction, so two open tabs
// cannot overwrite each other.

const NAME = "job-tracker";
const STORE = "state";
const KEY = "state";

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    // A later version of the database itself counts as newer data.
    request.onerror = () =>
      reject(
        request.error?.name === "VersionError" ? new UnreadableStateError(true) : request.error,
      );
  });

/** Applies a synchronous change and returns what was stored. If it throws, nothing is written. */
export async function updateState(change: (state: LocalState) => LocalState): Promise<LocalState> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const read = store.get(KEY);
      let next: LocalState;
      let failure: unknown;
      read.onsuccess = () => {
        try {
          const held = read.result === undefined ? emptyState() : readState(read.result);
          next = change(held);
          if (next !== held) store.put(stateSchema.parse(next), KEY);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(next);
      tx.onabort = () => reject(failure ?? tx.error);
    });
  } finally {
    db.close();
  }
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T) {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** What is stored, unchecked: for saving a copy of data that cannot be read. */
export const rawState = () =>
  withStore<unknown>("readonly", (store) => {
    const read = store.get(KEY);
    return () => read.result;
  });

/** Replaces the stored value only if it is still damaged: another tab may have fixed it. */
const whileDamaged = (run: (store: IDBObjectStore, stored: unknown) => void) =>
  withStore("readwrite", (store) => {
    const read = store.get(KEY);
    read.onsuccess = () => {
      try {
        readState(read.result);
      } catch (error) {
        if (error instanceof UnreadableStateError && !error.newer) run(store, read.result);
      }
    };
    return () => undefined;
  });

export const discardDamaged = () => whileDamaged((store) => store.delete(KEY));

export const keepReadable = () =>
  whileDamaged((store, stored) => {
    const kept = salvage(stored);
    if (kept) store.put(kept, KEY);
  });

/** Ask the browser not to evict the data when space runs short. It may say no. */
export const keepStorage = () => navigator.storage?.persist?.().catch(() => false);
