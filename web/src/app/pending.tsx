// Bills that couldn't be read yet (no signal, or every reader down) are kept on this phone with the
// split they belong to, and read automatically once a connection is back. Photos are a few hundred
// KB, so they live in IndexedDB rather than localStorage.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BillSession } from "../shared/model";
import type { ScanReply } from "../shared/scan";
import type { ScanRequestBody } from "../shared/types";
import { api, ApiError } from "./api";

export interface PendingScan {
  id: string;
  session: BillSession;
  source: { imageDataUrl?: string; text?: string };
  orders: ScanRequestBody["orders"];
  createdAt: number;
  attempts: number;
  status: "waiting" | "reading" | "ready" | "failed";
  lastError?: string;
  reply?: ScanReply;
}

/** Errors worth waiting out. Only a 400 is final: the photo itself couldn't be read, and retrying
 *  won't help. Everything else, a signed-out session included, waits until it can be read. */
export const canWaitOut = (error: unknown) => !(error instanceof ApiError && error.status === 400);

// --- IndexedDB, with an in-memory fallback where it's unavailable (private mode) -------------

const DB = "ethrayi", STORE = "pending";
let memory: PendingScan[] = [];
function db(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const conn = await db();
  if (!conn) return null;
  return new Promise((resolve) => {
    const req = run(conn.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
async function loadAll(): Promise<PendingScan[]> {
  const all = await tx<PendingScan[]>("readonly", (s) => s.getAll() as IDBRequest<PendingScan[]>);
  return (all ?? memory).sort((a, b) => b.createdAt - a.createdAt);
}
async function write(item: PendingScan) {
  memory = [...memory.filter((m) => m.id !== item.id), item];
  await tx("readwrite", (s) => s.put(item));
}
async function erase(id: string) {
  memory = memory.filter((m) => m.id !== id);
  await tx("readwrite", (s) => s.delete(id));
}

// --- The queue ---------------------------------------------------------------------------------

interface Pending {
  items: PendingScan[];
  save(entry: Pick<PendingScan, "session" | "source" | "orders">, error?: string): Promise<string>;
  remove(id: string): Promise<void>;
  retryNow(id?: string): void;
}

const PendingContext = createContext<Pending | null>(null);
const RETRY_EVERY_MS = 45_000;

export function PendingProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<PendingScan[]>([]);
  const running = useRef(false);
  const refresh = useCallback(async () => setItems(await loadAll()), []);

  const attempt = useCallback(async (item: PendingScan) => {
    await write({ ...item, status: "reading" });
    await refresh();
    try {
      const reply = await api<ScanReply>("/api/scan", { body: { ...item.source, orders: item.orders }, signal: AbortSignal.timeout(90_000) });
      await write({ ...item, status: "ready", reply, lastError: undefined });
    } catch (error) {
      const message = (error as Error)?.message ?? "Couldn't read it yet.";
      await write({ ...item, status: canWaitOut(error) ? "waiting" : "failed", attempts: item.attempts + 1, lastError: message });
    }
    await refresh();
  }, [refresh]);

  /** Tries every bill still waiting, one at a time, while there's a connection. */
  const runQueue = useCallback(async (only?: string) => {
    if (running.current || navigator.onLine === false) return;
    running.current = true;
    try {
      for (const item of await loadAll()) {
        if (only ? item.id === only && item.status !== "ready" : item.status === "waiting" || item.status === "reading") await attempt(item);
      }
    } finally { running.current = false; }
  }, [attempt]);

  useEffect(() => {
    void refresh().then(() => runQueue());
    const kick = () => void runQueue();
    const onVisible = () => { if (document.visibilityState === "visible") kick(); };
    window.addEventListener("online", kick);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(kick, RETRY_EVERY_MS);
    return () => { window.removeEventListener("online", kick); document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
  }, [refresh, runQueue]);

  const value = useMemo<Pending>(() => ({
    items,
    async save(entry, error) {
      const id = crypto.randomUUID();
      await write({ ...entry, id, createdAt: Date.now(), attempts: 0, status: "waiting", lastError: error });
      await refresh();
      return id;
    },
    async remove(id) { await erase(id); await refresh(); },
    retryNow(id) { void runQueue(id); },
  }), [items, refresh, runQueue]);

  return <PendingContext.Provider value={value}>{children}</PendingContext.Provider>;
}

export function usePending(): Pending {
  const pending = useContext(PendingContext);
  if (!pending) throw new Error("usePending outside PendingProvider");
  return pending;
}

/** Whether the phone thinks it's online, kept live. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}
