// Port of Ethrayi/Models/People.swift and BillSession.swift. All money is integer paise.

import { allocateKeyed } from "./allocator";
import { mealName, printedHour } from "./meal";

export interface Person { id: string; name: string; colorIndex: number }
export interface Group { id: string; name: string; memberIds: string[]; colorIndex: number }

/** Someone taking part in one bill: a saved person, or a placeholder ("Person 1") from scan-first. */
export interface Participant { id: string; personId: string | null; name: string; colorIndex: number }

/** A dish someone said they wanted, before the bill arrives. No price yet. */
export interface PreOrderItem { id: string; participantId: string; name: string; quantity: number; matchedReceiptItemId?: string | null }

export const CHARGE_KINDS = ["gst", "cgst", "sgst", "igst", "vat", "serviceCharge", "serviceTax", "packaging", "delivery", "tip", "discount", "roundOff", "other"] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const CHARGE_LABELS: Record<ChargeKind, string> = {
  gst: "GST", cgst: "CGST", sgst: "SGST", igst: "IGST", vat: "VAT", serviceCharge: "Service Charge",
  serviceTax: "Service Tax", packaging: "Packaging Charge", delivery: "Delivery Charge", tip: "Tip",
  discount: "Discount", roundOff: "Round Off", other: "Other Charge",
};

export type ChargeBucket = "tax" | "service" | "discount" | "other";
export function bucketOf(kind: ChargeKind): ChargeBucket {
  switch (kind) {
    case "gst": case "cgst": case "sgst": case "igst": case "vat": case "serviceTax": return "tax";
    case "serviceCharge": case "packaging": case "delivery": case "tip": return "service";
    case "discount": return "discount";
    default: return "other";
  }
}

/** Anything on the bill that isn't a dish. Discounts are negative. */
export interface ReceiptCharge { id: string; kind: ChargeKind; label: string; amount: number; isIncludedInPrices: boolean }

/** One line of food, plus how it's shared: participant id → weight. Empty = unassigned. */
export interface ReceiptItem {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  shares: Record<string, number>;
  matchConfidence?: number | null;
  needsConfirmation: boolean;
  isConfirmed: boolean;
}

export interface Receipt {
  restaurantName: string | null;
  items: ReceiptItem[];
  charges: ReceiptCharge[];
  printedGrandTotal: number | null;
  rawText: string;
  scannedAt: number;
  /** Printed on the bill, "YYYY-MM-DDTHH:MM" local time. */
  billedAt: string | null;
  printedSubtotal: number | null;
  /** A printed total that disagreed by more than rounding — kept for the warning, not used. */
  suspectPrintedTotal: number | null;
  /** Read by the backup reader because the user's own one failed: worth a glance at the prices. */
  readByBackup?: boolean;
}

export type Stage = "people" | "order" | "review" | "done";

export interface BillSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  participants: Participant[];
  preOrders: PreOrderItem[];
  receipt: Receipt | null;
  isSettled: boolean;
  groupId: string | null;
  isTitleCustom: boolean;
}

export const uid = () => crypto.randomUUID();

export function initials(name: string): string {
  const letters = name.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0] ?? "");
  return letters.length ? letters.join("").toUpperCase() : "?";
}

export const isPlaceholder = (p: Participant) => p.personId === null && p.name.startsWith("Person ");
export const participantFrom = (person: Person): Participant => ({ id: uid(), personId: person.id, name: person.name, colorIndex: person.colorIndex });

// --- Items -----------------------------------------------------------------------------------

export const isAssigned = (item: ReceiptItem) => Object.values(item.shares).some((w) => w > 0);

/** Positive-weight shares in a stable order, so results never depend on object key order. */
export function activeShares(item: ReceiptItem): { key: string; weight: number }[] {
  return Object.entries(item.shares).filter(([, w]) => w > 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, weight]) => ({ key, weight }));
}

/** Splits the line total across its participants, exactly. */
export function splitItem(item: ReceiptItem): Map<string, number> {
  const weights = activeShares(item);
  return weights.length ? allocateKeyed(item.lineTotal, weights) : new Map();
}

export function newItem(partial: Partial<ReceiptItem> = {}): ReceiptItem {
  return { id: uid(), name: "", quantity: 1, unitPrice: 0, lineTotal: 0, shares: {}, needsConfirmation: false, isConfirmed: false, ...partial };
}

// --- Receipt ---------------------------------------------------------------------------------

export const itemsSubtotal = (r: Receipt) => r.items.reduce((t, i) => t + i.lineTotal, 0);
export const addedCharges = (r: Receipt) => r.charges.filter((c) => !c.isIncludedInPrices);
export const chargesTotal = (r: Receipt) => addedCharges(r).reduce((t, c) => t + c.amount, 0);
export const computedGrandTotal = (r: Receipt) => itemsSubtotal(r) + chargesTotal(r);
export const hasInclusiveTax = (r: Receipt) => r.charges.some((c) => c.isIncludedInPrices);
export const hasTax = (r: Receipt) => r.charges.some((c) => bucketOf(c.kind) === "tax");

// --- Session ---------------------------------------------------------------------------------

export function newSession(title: string, participants: Participant[], groupId: string | null = null): BillSession {
  const now = Date.now();
  return { id: uid(), title, createdAt: now, updatedAt: now, participants, preOrders: [], receipt: null, isSettled: false, groupId, isTitleCustom: false };
}

export const hasReceipt = (s: BillSession) => (s.receipt?.items.length ?? 0) > 0;
export const unassignedItems = (s: BillSession) => s.receipt?.items.filter((i) => !isAssigned(i)) ?? [];
export const preOrdersFor = (s: BillSession, participantId: string) => s.preOrders.filter((o) => o.participantId === participantId);

export function nextPlaceholderName(s: BillSession): string {
  const existing = new Set(s.participants.map((p) => p.name));
  let index = s.participants.length + 1;
  while (existing.has(`Person ${index}`)) index++;
  return `Person ${index}`;
}

/** The hour the meal happened: the bill's own clock when it printed one. */
function occurredHour(s: BillSession): number {
  return printedHour(s.receipt?.billedAt) ?? new Date(s.createdAt).getHours();
}

/** The user's own name wins; otherwise the meal is named from the bill's clock. */
export const displayTitle = (s: BillSession) => (s.isTitleCustom && s.title ? s.title : mealName(occurredHour(s)));
export const displayVenue = (s: BillSession) => s.receipt?.restaurantName ?? displayTitle(s);

/** "1 Aug 2026, 11:31" from the bill's printed time, else when the split started. */
export function occurredLabel(s: BillSession): string {
  const billed = s.receipt?.billedAt?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  const date = billed ? new Date(+billed[1]!, +billed[2]! - 1, +billed[3]!, +billed[4]!, +billed[5]!) : new Date(s.createdAt);
  return date.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Sort key and month grouping for History. */
export function occurredAt(s: BillSession): number {
  const billed = s.receipt?.billedAt?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return billed ? new Date(+billed[1]!, +billed[2]! - 1, +billed[3]!, +billed[4]!, +billed[5]!).getTime() : s.createdAt;
}
