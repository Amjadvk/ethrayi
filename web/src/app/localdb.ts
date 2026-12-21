// On-phone storage for everyone who isn't the owner: their people, groups, history and "you" live
// here (IndexedDB), never on the server. Kept per account, so two people signing in on one phone
// don't see each other's. Home Screen apps on iPhone are exempt from Safari's clearing of unused
// website data; a backup file (exportBackup) covers the rest.

import type { LocalData } from "../shared/backup";
export { makeBackup, mergeBackup, parseBackup, type Backup, type LocalData } from "../shared/backup";

const DB_NAME = "ethrayi-local";
const STORE = "kv";

const EMPTY: LocalData = { people: [], groups: [], splits: [], me: null };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

const key = (account: string, name: keyof LocalData) => `${account}:${name}`;

export async function readLocal(account: string): Promise<LocalData> {
  const out = { ...EMPTY };
  for (const name of Object.keys(EMPTY) as (keyof LocalData)[]) {
    const value = await run("readonly", (s) => s.get(key(account, name)));
    if (value !== undefined) (out as Record<string, unknown>)[name] = value;
  }
  return out;
}

export async function writeLocal<K extends keyof LocalData>(account: string, name: K, value: LocalData[K]): Promise<void> {
  await run("readwrite", (s) => s.put(value, key(account, name)));
}

