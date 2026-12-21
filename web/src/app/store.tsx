// The web equivalent of Ethrayi/Core/AppStore.swift. People, groups and finished splits live on the
// server for the owner, and on the phone (localdb.ts) for everyone else; the screens can't tell the
// difference. The split in progress lives in this browser until it's finished.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { defaultTitle } from "../shared/meal";
import { newSession, participantFrom, uid, type BillSession, type Group, type Person, type Stage } from "../shared/model";
import { api, type Me } from "./api";
import { makeBackup, mergeBackup, parseBackup, readLocal, writeLocal, type Backup } from "./localdb";

export interface ActiveFlow { session: BillSession; step: Stage; startsAtReview: boolean }

export type FlowStage = Stage;

interface Store {
  me: Me;
  /** False until on-phone data has loaded (cloud accounts start ready, from the cache). */
  ready: boolean;
  /** Everything kept for this account, as a file to save. */
  exportBackup(): Backup;
  /** Adds a backup file's contents; returns how many splits it held. */
  importBackup(text: string): Promise<number>;
  /** The saved person who is the signed-in user, if they told us their name. */
  you: Person | null;
  setYou(name: string): Promise<void>;
  /** A fresh split with "you" already at the table, plus whoever else is given. */
  startSession(others?: Person[], title?: string, groupId?: string | null): BillSession;
  people: Person[];
  groups: Group[];
  history: BillSession[];
  historyLoaded: boolean;
  addPerson(name: string): Promise<Person>;
  renamePerson(id: string, name: string): Promise<void>;
  deletePerson(id: string): Promise<void>;
  addGroup(name: string, memberIds: string[]): Promise<void>;
  updateGroup(group: Group): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  members(group: Group): Person[];
  rankedGroups(limit?: number): Group[];
  dishSuggestions(query: string, limit?: number): string[];
  saveSplit(session: BillSession): Promise<void>;
  /** A finished split by id: from what's loaded, or the server for cloud accounts. */
  findSplit(id: string): Promise<BillSession | null>;
  deleteSplit(id: string): Promise<void>;
  flow: ActiveFlow | null;
  setFlow(flow: ActiveFlow | null): void;
  /** Changes the split in progress based on its latest state, so rapid taps never overwrite each other. */
  updateFlow(change: (flow: ActiveFlow) => ActiveFlow): void;
}

const StoreContext = createContext<Store | null>(null);

function cached<T>(name: string, fallback: T): T {
  try { const raw = localStorage.getItem(`ethrayi.cache.${name}`); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
function keep(name: string, value: unknown) {
  try { localStorage.setItem(`ethrayi.cache.${name}`, JSON.stringify(value)); } catch { /* full or private mode */ }
}
const FLOW_KEY = "ethrayi.flow";

function loadFlow(): ActiveFlow | null {
  try { const raw = localStorage.getItem(FLOW_KEY); return raw ? (JSON.parse(raw) as ActiveFlow) : null; } catch { return null; }
}

export function StoreProvider({ me, children }: { me: Me; children: ReactNode }) {
  const onPhone = me.storage === "device";
  // Cloud: kept on the phone too, so the app is useful with no signal. On-phone: loaded below.
  const [people, setPeople] = useState<Person[]>(() => (onPhone ? [] : cached("people", [])));
  const [groups, setGroups] = useState<Group[]>(() => (onPhone ? [] : cached("groups", [])));
  const [history, setHistory] = useState<BillSession[]>(() => (onPhone ? [] : cached("history", [])));
  const [historyLoaded, setHistoryLoaded] = useState(() => !onPhone && cached<BillSession[] | null>("history", null) !== null);
  const [ready, setReady] = useState(!onPhone);
  const [flow, setFlowState] = useState<ActiveFlow | null>(loadFlow);
  const [youId, setYouId] = useState<string | null>(me.mePersonId);

  useEffect(() => { if (!onPhone) keep("people", people); else if (ready) void writeLocal(me.account, "people", people); }, [people, onPhone, ready, me.account]);
  useEffect(() => { if (!onPhone) keep("groups", groups); else if (ready) void writeLocal(me.account, "groups", groups); }, [groups, onPhone, ready, me.account]);
  useEffect(() => {
    if (!onPhone) { if (historyLoaded) keep("history", history.slice(0, 60)); }
    else if (ready) void writeLocal(me.account, "splits", history);
  }, [history, historyLoaded, onPhone, ready, me.account]);
  useEffect(() => { if (onPhone && ready) void writeLocal(me.account, "me", youId); }, [youId, onPhone, ready, me.account]);

  useEffect(() => {
    if (onPhone) {
      readLocal(me.account).then((data) => {
        setPeople(data.people); setGroups(data.groups); setHistory(data.splits); setYouId(data.me);
        setHistoryLoaded(true); setReady(true);
      }).catch(() => { setHistoryLoaded(true); setReady(true); });
      return;
    }
    api<Person[]>("/api/people").then(setPeople).catch(() => {});
    api<Group[]>("/api/groups").then(setGroups).catch(() => {});
    api<BillSession[]>("/api/splits").then((h) => { setHistory(h); setHistoryLoaded(true); }).catch(() => setHistoryLoaded(true));
  }, [onPhone, me.account]);

  const setFlow = useCallback((next: ActiveFlow | null) => setFlowState(next), []);
  const updateFlow = useCallback((change: (flow: ActiveFlow) => ActiveFlow) => setFlowState((current) => (current ? change(current) : current)), []);
  // Keep the split in progress across reloads (and the camera's page refreshes on some phones).
  useEffect(() => {
    try { if (flow) localStorage.setItem(FLOW_KEY, JSON.stringify(flow)); else localStorage.removeItem(FLOW_KEY); } catch { /* private mode */ }
  }, [flow]);

  /** The least-used palette slot, so new people spread across the colours. */
  const nextColorIndex = useCallback(() => {
    const counts = new Array(8).fill(0);
    for (const p of people) if (p.colorIndex >= 0 && p.colorIndex < 8) counts[p.colorIndex]++;
    return counts.indexOf(Math.min(...counts));
  }, [people]);

  const you = people.find((p) => p.id === youId) ?? null;

  const store = useMemo<Store>(() => ({
    me, ready, people, groups, history, historyLoaded, flow, setFlow, updateFlow, you,

    exportBackup() {
      return makeBackup({ people, groups, splits: history, me: youId });
    },
    async importBackup(text) {
      const backup = parseBackup(text);
      if (!onPhone) throw new Error("Your history is kept on the server, so there's nothing to restore here.");
      const merged = mergeBackup({ people, groups, splits: history, me: youId }, backup);
      setPeople(merged.people); setGroups(merged.groups); setHistory(merged.splits); setYouId(merged.me);
      return backup.splits.length;
    },

    async setYou(name) {
      const trimmed = name.trim().replace(/\s+/g, " ");
      const existing = people.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
      const person = existing ?? (onPhone ? { id: uid(), name: trimmed, colorIndex: 0 } : await api<Person>("/api/people", { body: { name: trimmed, colorIndex: 0 } }));
      if (!existing) setPeople((list) => [person, ...list]);
      if (!onPhone) await api("/api/settings", { method: "PUT", body: { mePersonId: person.id } });
      setYouId(person.id);
    },
    startSession(others = [], title, groupId = null) {
      const atTable = [...(you ? [you] : []), ...others.filter((p) => p.id !== you?.id)];
      return newSession(title ?? defaultTitle(), atTable.map(participantFrom), groupId);
    },

    async addPerson(name) {
      const trimmed = name.trim().replace(/\s+/g, " ");
      const existing = people.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
      if (existing) return existing;
      const person = onPhone ? { id: uid(), name: trimmed, colorIndex: nextColorIndex() }
        : await api<Person>("/api/people", { body: { name: trimmed, colorIndex: nextColorIndex() } });
      setPeople((list) => [...list, person]);
      return person;
    },
    async renamePerson(id, name) {
      if (!onPhone) await api(`/api/people/${id}`, { method: "PUT", body: { name } });
      setPeople((list) => list.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)));
    },
    async deletePerson(id) {
      if (!onPhone) await api(`/api/people/${id}`, { method: "DELETE" });
      setPeople((list) => list.filter((p) => p.id !== id));
      setGroups((list) => list.map((g) => ({ ...g, memberIds: g.memberIds.filter((m) => m !== id) })));
    },
    async addGroup(name, memberIds) {
      const fields = { name: name.trim(), memberIds, colorIndex: groups.length % 8 };
      const group = onPhone ? { id: uid(), ...fields } : await api<Group>("/api/groups", { body: fields });
      setGroups((list) => [...list, group]);
    },
    async updateGroup(group) {
      if (!onPhone) await api(`/api/groups/${group.id}`, { method: "PUT", body: { name: group.name, memberIds: group.memberIds } });
      setGroups((list) => list.map((g) => (g.id === group.id ? group : g)));
    },
    async deleteGroup(id) {
      if (!onPhone) await api(`/api/groups/${id}`, { method: "DELETE" });
      setGroups((list) => list.filter((g) => g.id !== id));
    },
    members(group) {
      return group.memberIds.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => !!p);
    },
    rankedGroups(limit) {
      const lastUsed = new Map<string, number>();
      for (const s of history) if (s.groupId) lastUsed.set(s.groupId, Math.max(lastUsed.get(s.groupId) ?? 0, s.createdAt));
      const ranked = groups.map((g, index) => ({ g, index, used: lastUsed.get(g.id) ?? -1 }))
        .sort((a, b) => (b.used - a.used) || (a.index - b.index)).map((x) => x.g);
      return limit ? ranked.slice(0, limit) : ranked;
    },
    dishSuggestions(query, limit = 10) {
      const q = query.trim().toLowerCase();
      const counts = new Map<string, number>();
      for (const s of history) {
        for (const item of s.receipt?.items ?? []) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
        for (const order of s.preOrders) counts.set(order.name, (counts.get(order.name) ?? 0) + 1);
      }
      return [...counts.entries()]
        .filter(([name]) => name && (!q || name.toLowerCase().includes(q)) && name.toLowerCase() !== q)
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
        .slice(0, limit).map(([name]) => name);
    },
    async saveSplit(session) {
      if (!onPhone) await api("/api/splits", { body: { session } });
      setHistory((list) => [{ ...session, isSettled: true }, ...list.filter((s) => s.id !== session.id)]);
    },
    async deleteSplit(id) {
      if (!onPhone) await api(`/api/splits/${id}`, { method: "DELETE" });
      setHistory((list) => list.filter((s) => s.id !== id));
    },
    async findSplit(id) {
      const loaded = history.find((s) => s.id === id);
      if (loaded || onPhone) return loaded ?? null;
      return api<BillSession>(`/api/splits/${id}`).catch(() => null);
    },
  }), [me, ready, onPhone, people, groups, history, historyLoaded, flow, setFlow, updateFlow, nextColorIndex, you, youId]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useStore outside StoreProvider");
  return store;
}
