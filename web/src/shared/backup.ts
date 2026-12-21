// The backup file for on-phone data (app/localdb.ts): what's in it, reading it back, and merging it
// into what's already on the phone without losing anything.

import type { BillSession, Group, Person } from "./model";

export interface LocalData { people: Person[]; groups: Group[]; splits: BillSession[]; me: string | null }
export const EMPTY: LocalData = { people: [], groups: [], splits: [], me: null };

export interface Backup { app: "ethrayi"; version: 1; exportedAt: string; people: Person[]; groups: Group[]; splits: BillSession[]; me: string | null }

export function makeBackup(data: LocalData): Backup {
  return { app: "ethrayi", version: 1, exportedAt: new Date().toISOString(), ...data };
}

/** Reads a backup file. Throws a readable message when it isn't one. */
export function parseBackup(text: string): Backup {
  let json: Partial<Backup>;
  try { json = JSON.parse(text) as Partial<Backup>; } catch { throw new Error("That file isn't an Ethrayi backup."); }
  if (json.app !== "ethrayi" || !Array.isArray(json.people) || !Array.isArray(json.groups) || !Array.isArray(json.splits)) {
    throw new Error("That file isn't an Ethrayi backup.");
  }
  return { app: "ethrayi", version: 1, exportedAt: String(json.exportedAt ?? ""), people: json.people, groups: json.groups, splits: json.splits, me: json.me ?? null };
}

/** Adds a backup to what's here: anything with the same id is replaced, nothing is lost. */
export function mergeBackup(current: LocalData, backup: Backup): LocalData {
  const byId = <T extends { id: string }>(a: T[], b: T[]) => [...new Map([...a, ...b].map((x) => [x.id, x])).values()];
  return {
    people: byId(current.people, backup.people),
    groups: byId(current.groups, backup.groups),
    splits: byId(current.splits, backup.splits).sort((x, y) => y.createdAt - x.createdAt),
    me: current.me ?? backup.me,
  };
}
