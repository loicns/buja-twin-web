import type { ModelState, Settings } from "./model";

interface Snapshot {
  state: ModelState;
  settings: Settings;
  key: string;
  saved: number;
  checks: ArrayBuffer[];
}

const STORE = "states";
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open("buja-city-hydraulics-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, {keyPath: "saved"});
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Local simulation storage is blocked"));
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

function checksums(key: string, settings: Settings, state: ModelState): Promise<ArrayBuffer[]> {
  const {water, flux, ...metadata} = state;
  const header = new TextEncoder().encode(JSON.stringify({key, settings, metadata}));
  return Promise.all([header, water, flux].map(bytes =>
    crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer)));
}

function matches(a: ArrayBuffer, b: ArrayBuffer): boolean {
  const other = new Uint8Array(b);
  return a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === other[i]);
}

/** Commit the complete accepted state and prune older entries in one local transaction. */
export async function save(key: string, settings: Settings, state: ModelState): Promise<void> {
  const db = await openDatabase();
  const record: Snapshot = {key, settings, state, saved: Date.now(), checks: await checksums(key, settings, state)};
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    store.put(record);
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const expired of keys.result.slice(0, -2)) store.delete(expired);
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function recover(key: string): Promise<Snapshot> {
  const db = await openDatabase();
  const entries = await new Promise<Snapshot[]>((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  for (const snapshot of entries.reverse()) {
    if (snapshot.key !== key) continue;
    try {
      const checks = await checksums(key, snapshot.settings, snapshot.state);
      if (checks.every((hash, i) => matches(hash, snapshot.checks[i]))) return snapshot;
    } catch {
      // Try the previous committed generation after damaged or incompatible local data.
    }
  }
  throw new Error("No verified local checkpoint for this release");
}
