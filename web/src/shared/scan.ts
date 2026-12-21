// What the bill reader returns, and how it becomes an editable Receipt with matches applied.
//
// The reader extracts the lines and maps people's orders onto them. Everything after that is the
// app's own deterministic code: tax inclusion is settled by the printed total (port of
// ReceiptParser.resolveTaxInclusion) and the split is computed by billCalculator.

import { repairReading } from "./repair";
import { bucketOf, CHARGE_KINDS, CHARGE_LABELS, computedGrandTotal, itemsSubtotal, newItem, uid,
  type BillSession, type ChargeKind, type PreOrderItem, type Receipt, type ReceiptCharge } from "./model";

export interface ScannedItem { name: string; qty: number; unitPricePaise: number; lineTotalPaise: number }
export interface ScannedCharge { kind: ChargeKind; label: string; amountPaise: number; includedInPrices: boolean }
export interface OrderMatch { orderId: string; itemIndex: number; confidence: number }
export interface ScanReply {
  restaurant: string | null;
  billedAt: string | null;
  items: ScannedItem[];
  charges: ScannedCharge[];
  printedSubtotalPaise: number | null;
  printedTotalPaise: number | null;
  matches: OrderMatch[];
  /** Which reader produced it: the user's own (primary) or Workers AI after that failed (backup). */
  reader?: "primary" | "backup";
}

export class ScanParseError extends Error {}

/** Matches at or above this are assigned outright; between the two they're assigned but flagged. */
export const AUTO_ASSIGN_CONFIDENCE = 0.8;
export const SUGGEST_CONFIDENCE = 0.5;
/** A printed total within this of our arithmetic is restaurant rounding, reconciled openly. */
export const ROUNDING_TOLERANCE_PAISE = 100;

export function parseScanReply(text: string): ScanReply {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ScanParseError("The bill couldn't be read.");
  let raw: any;
  try { raw = JSON.parse(text.slice(start, end + 1)); } catch { throw new ScanParseError("The bill couldn't be read."); }
  if (typeof raw !== "object" || raw === null || !Array.isArray(raw.items)) throw new ScanParseError("The bill couldn't be read.");

  const int = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback);
  const optInt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  return {
    restaurant: str(raw.restaurant) || null,
    billedAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(str(raw.billedAt)) ? str(raw.billedAt).slice(0, 16) : null,
    items: raw.items
      .filter((i: any) => i && typeof i === "object" && str(i.name))
      .map((i: any): ScannedItem => {
        const qty = Math.max(1, int(i.qty, 1));
        const lineTotal = int(i.lineTotalPaise, int(i.unitPricePaise) * qty);
        return { name: str(i.name), qty, unitPricePaise: int(i.unitPricePaise, Math.round(lineTotal / qty)), lineTotalPaise: lineTotal };
      }),
    charges: (Array.isArray(raw.charges) ? raw.charges : [])
      .filter((c: any) => c && typeof c === "object" && typeof c.amountPaise === "number")
      .map((c: any): ScannedCharge => {
        const kind: ChargeKind = CHARGE_KINDS.includes(c.kind) ? c.kind : "other";
        return { kind, label: str(c.label) || CHARGE_LABELS[kind], amountPaise: int(c.amountPaise), includedInPrices: c.includedInPrices === true };
      }),
    printedSubtotalPaise: optInt(raw.printedSubtotalPaise),
    printedTotalPaise: optInt(raw.printedTotalPaise),
    matches: cleanMatches(raw.matches),
  };
}

/** The reply to "re-run matching": just {"matches": [...]}. */
export function parseMatches(text: string): OrderMatch[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  try { return cleanMatches(JSON.parse(text.slice(start, end + 1)).matches); } catch { return []; }
}

function cleanMatches(matches: unknown): OrderMatch[] {
  return (Array.isArray(matches) ? matches : [])
    .filter((m: any) => m && typeof m.orderId === "string" && Number.isInteger(m.itemIndex))
    .map((m: any): OrderMatch => ({ orderId: m.orderId, itemIndex: m.itemIndex, confidence: typeof m.confidence === "number" ? Math.min(1, Math.max(0, m.confidence)) : 0 }));
}

export function receiptFrom(read: ScanReply, rawText = ""): Receipt {
  const reply = repairReading(read); // prove the reading with the bill's own arithmetic first
  const receipt: Receipt = {
    restaurantName: reply.restaurant,
    items: reply.items.map((i) => newItem({ name: i.name, quantity: i.qty, unitPrice: i.unitPricePaise, lineTotal: i.lineTotalPaise })),
    charges: reply.charges.map((c): ReceiptCharge => ({ id: uid(), kind: c.kind, label: c.label, amount: c.amountPaise, isIncludedInPrices: c.includedInPrices })),
    printedGrandTotal: reply.printedTotalPaise,
    rawText,
    scannedAt: Date.now(),
    billedAt: reply.billedAt,
    printedSubtotal: reply.printedSubtotalPaise,
    suspectPrintedTotal: null,
    readByBackup: read.reader === "backup",
  };
  resolveTaxInclusion(receipt);
  reconcilePrintedTotal(receipt);
  return receipt;
}

/** Port of ReceiptParser.resolveTaxInclusion: the printed grand total decides whether tax lines
 *  are inside the item prices (total ≈ items) or on top (total ≈ items + tax). Ties go to on top. */
export function resolveTaxInclusion(receipt: Receipt): void {
  const taxes = receipt.charges.filter((c) => bucketOf(c.kind) === "tax");
  if (taxes.length === 0 || receipt.printedGrandTotal === null) return;
  const items = itemsSubtotal(receipt);
  const taxTotal = taxes.reduce((t, c) => t + c.amount, 0);
  const otherTotal = receipt.charges.filter((c) => bucketOf(c.kind) !== "tax").reduce((t, c) => t + c.amount, 0);
  const exclusiveGap = Math.abs(items + otherTotal + taxTotal - receipt.printedGrandTotal);
  const inclusiveGap = Math.abs(items + otherTotal - receipt.printedGrandTotal);
  const inclusive = inclusiveGap < exclusiveGap;
  for (const tax of taxes) tax.isIncludedInPrices = inclusive;
}

/** A printed total that rounding can't explain is almost always a misread digit: keep it for the
 *  warning, but don't spread a phantom adjustment across everyone. */
export function reconcilePrintedTotal(receipt: Receipt): void {
  if (receipt.printedGrandTotal === null) return;
  if (Math.abs(receipt.printedGrandTotal - computedGrandTotal(receipt)) > ROUNDING_TOLERANCE_PAISE) {
    receipt.suspectPrintedTotal = receipt.printedGrandTotal;
    receipt.printedGrandTotal = null;
  }
}

export interface MatchSuggestion { id: string; preOrderId: string; preOrderName: string; participantId: string; receiptItemId: string; receiptItemName: string; score: number }

/** Port of OrderMatcher.apply's outcome: each confident match gives the person a share weighted by
 *  how many they ordered. Middling matches are assigned too, but returned for a quick look. */
export function applyMatches(receipt: Receipt, preOrders: PreOrderItem[], matches: OrderMatch[]): { preOrders: PreOrderItem[]; needsConfirmation: MatchSuggestion[] } {
  const orders = preOrders.map((o) => ({ ...o, matchedReceiptItemId: null as string | null }));
  const suggestions: MatchSuggestion[] = [];
  for (const match of matches) {
    const order = orders.find((o) => o.id === match.orderId);
    const item = receipt.items[match.itemIndex];
    if (!order || !item || match.confidence < SUGGEST_CONFIDENCE || order.matchedReceiptItemId) continue;
    if (item.isConfirmed) continue; // never override what the user decided
    item.shares = { ...item.shares, [order.participantId]: (item.shares[order.participantId] ?? 0) + Math.max(1, order.quantity) };
    item.matchConfidence = Math.min(item.matchConfidence ?? 1, match.confidence);
    order.matchedReceiptItemId = item.id;
    if (match.confidence < AUTO_ASSIGN_CONFIDENCE) {
      item.needsConfirmation = true;
      suggestions.push({ id: uid(), preOrderId: order.id, preOrderName: order.name, participantId: order.participantId, receiptItemId: item.id, receiptItemName: item.name, score: match.confidence });
    }
  }
  return { preOrders: orders, needsConfirmation: suggestions };
}

/** Puts a freshly read bill into a session: keeps assignments for identical lines from a previous
 *  scan and applies matches. Unlike the iOS app it never invents "Person 1 / Person 2" placeholders —
 *  the split screen asks for real names instead, with the field already focused. */
export function installReceipt(session: BillSession, receipt: Receipt, matches: OrderMatch[]): { session: BillSession; needsConfirmation: MatchSuggestion[] } {
  const previous = session.receipt;
  if (previous) {
    for (const item of receipt.items) {
      const old = previous.items.find((o) => o.name === item.name && Object.values(o.shares).some((w) => w > 0));
      if (old) { item.shares = { ...old.shares }; item.isConfirmed = old.isConfirmed; }
    }
  }
  const participants = session.participants;
  if (session.preOrders.length === 0) {
    return { session: { ...session, participants, receipt, updatedAt: Date.now() }, needsConfirmation: [] };
  }
  const result = applyMatches(receipt, session.preOrders, matches);
  return { session: { ...session, participants, receipt, preOrders: result.preOrders, updatedAt: Date.now() }, needsConfirmation: result.needsConfirmation };
}
