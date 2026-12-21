import type { BillSession } from "./model";

export type { Group, Person } from "./model";

/** What the client sends to read a bill: a photo, or typed/pasted bill text. */
export interface ScanRequestBody {
  imageDataUrl?: string;
  text?: string;
  /** Who ordered what, so the reader can map orders to lines. Names only — never ids of people. */
  orders: { id: string; person: string; dish: string; quantity: number }[];
}

/** Re-run matching against a bill already read. */
export interface MatchRequestBody {
  items: { index: number; name: string; quantity: number }[];
  orders: ScanRequestBody["orders"];
}

/** A saved split as stored: the whole session, sealed. */
export interface SavedSplit { session: BillSession }
