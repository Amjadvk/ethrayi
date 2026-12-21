// Port of Ethrayi/Core/BillCalculator.swift — turns a session into an exact, deterministic split.
//
// 1. Each item's line total is split across its participants by weight.
// 2. Every charge (tax, service, packaging, discount, tip) is distributed proportionally to each
//    participant's food subtotal — never equally — and rounded once over all charges together,
//    so equal food always means an equal total.
// 3. Unassigned food is its own bucket, carrying its own share of tax, so it never inflates anyone.
// 4. Any gap against the printed grand total is distributed the same way and shown explicitly,
//    so participant totals always add up to the receipt.

import { allocateKeyed } from "./allocator";
import { formatPaise } from "./money";
import { activeShares, bucketOf, computedGrandTotal, isAssigned, itemsSubtotal, splitItem, type BillSession, type ReceiptItem } from "./model";

export type LineRole = "item" | "charge" | "discount" | "adjustment" | "included";
export interface BreakdownLine { title: string; detail: string | null; amount: number; role: LineRole }

export interface ParticipantBill {
  participantId: string;
  name: string;
  colorIndex: number;
  itemLines: BreakdownLine[];
  chargeLines: BreakdownLine[];
  subtotal: number;
  chargesTotal: number;
  total: number;
  isUnassignedBucket: boolean;
}

export interface BillSplit {
  participants: ParticipantBill[];
  unassigned: ParticipantBill | null;
  unassignedItems: ReceiptItem[];
  foodTotal: number;
  taxTotal: number;
  serviceTotal: number;
  discountTotal: number;
  otherTotal: number;
  includedTaxTotal: number;
  grandTotal: number;
  reconciliation: number;
  printedGrandTotal: number | null;
}

export const UNASSIGNED_KEY = "00000000-0000-0000-0000-0000000000ff";

export function isBalanced(split: BillSplit): boolean {
  const sum = split.participants.reduce((t, p) => t + p.total, 0) + (split.unassigned?.total ?? 0);
  return sum === split.grandTotal;
}

export function emptySplit(): BillSplit {
  return { participants: [], unassigned: null, unassignedItems: [], foodTotal: 0, taxTotal: 0, serviceTotal: 0, discountTotal: 0, otherTotal: 0, includedTaxTotal: 0, grandTotal: 0, reconciliation: 0, printedGrandTotal: null };
}

export function splitSession(session: BillSession): BillSplit {
  const receipt = session.receipt;
  if (!receipt) return emptySplit();
  const split = emptySplit();
  split.printedGrandTotal = receipt.printedGrandTotal;

  // --- 1. Food, per participant ---------------------------------------------------------------
  const itemLines = new Map<string, BreakdownLine[]>();
  const subtotals = new Map<string, number>();
  const unassignedLines: BreakdownLine[] = [];
  let unassignedSubtotal = 0;
  const push = <T,>(map: Map<string, T[]>, key: string, value: T) => map.set(key, [...(map.get(key) ?? []), value]);

  for (const item of receipt.items) {
    if (!isAssigned(item)) {
      unassignedLines.push({ title: item.name, detail: detail(item, null), amount: item.lineTotal, role: "item" });
      unassignedSubtotal += item.lineTotal;
      continue;
    }
    const shares = splitItem(item);
    const weights = activeShares(item);
    const totalWeight = weights.reduce((t, w) => t + w.weight, 0);
    for (const { key, weight } of weights) {
      const amount = shares.get(key) ?? 0;
      const fraction = totalWeight > 0 && weight !== totalWeight ? `${weight}/${totalWeight}` : null;
      push(itemLines, key, { title: item.name, detail: detail(item, fraction), amount, role: "item" });
      subtotals.set(key, (subtotals.get(key) ?? 0) + amount);
    }
  }

  // --- 2. Weights for proportional distribution, in the session's participant order -----------
  const weightKeys = session.participants.map((p) => p.id).filter((id) => subtotals.has(id));
  // Items may reference participants that were removed; keep their money visible.
  for (const key of [...subtotals.keys()].sort()) if (!weightKeys.includes(key)) weightKeys.push(key);

  const distributionKeys = [...weightKeys];
  if (unassignedSubtotal !== 0 || unassignedLines.length > 0) {
    distributionKeys.push(UNASSIGNED_KEY);
    subtotals.set(UNASSIGNED_KEY, unassignedSubtotal);
  }
  const weights = distributionKeys.map((key) => ({ key, weight: Math.max(0, subtotals.get(key) ?? 0) }));

  // --- 3. Charges -----------------------------------------------------------------------------
  const chargeLines = new Map<string, BreakdownLine[]>();
  const chargeTotals = new Map<string, number>();

  // Charges are rounded cumulatively: after each charge, the running total of all charges so far is
  // allocated in one go, and this charge's line is the step from the previous allocation. Rounding
  // each charge on its own let the spare paise pile up on whoever came first, so two people with
  // the same food could owe ₹130.01 and ₹129.99. This way everyone's charges are a single rounding
  // of the whole (equal food, equal total), and each charge's lines still sum to it exactly.
  let running = 0;
  let given = new Map<string, number>();
  const distribute = (amount: number, label: string, role: LineRole) => {
    if (amount === 0 || weights.length === 0) return;
    running += amount;
    const now = allocateKeyed(running, weights);
    const before = given;
    given = now;
    for (const key of distributionKeys) {
      const share = (now.get(key) ?? 0) - (before.get(key) ?? 0);
      if (share === 0) continue;
      push(chargeLines, key, { title: label, detail: null, amount: share, role });
      chargeTotals.set(key, (chargeTotals.get(key) ?? 0) + share);
    }
  };

  for (const charge of receipt.charges) {
    if (charge.isIncludedInPrices) {
      // Already inside the item prices: show each person their share, never touch a total.
      if (weights.length) {
        const shares = allocateKeyed(charge.amount, weights);
        for (const key of distributionKeys) {
          const share = shares.get(key) ?? 0;
          if (share !== 0) push(chargeLines, key, { title: `${charge.label} (included)`, detail: null, amount: share, role: "included" });
        }
      }
      split.includedTaxTotal += charge.amount;
      continue;
    }
    const role: LineRole = charge.kind === "discount" || charge.amount < 0 ? "discount" : "charge";
    distribute(charge.amount, charge.label, role);
    switch (bucketOf(charge.kind)) {
      case "tax": split.taxTotal += charge.amount; break;
      case "service": split.serviceTotal += charge.amount; break;
      case "discount": split.discountTotal += charge.amount; break;
      default: split.otherTotal += charge.amount;
    }
  }

  // --- 4. Reconcile with the printed total ----------------------------------------------------
  const computed = computedGrandTotal(receipt);
  if (receipt.printedGrandTotal !== null && receipt.printedGrandTotal !== computed) {
    const delta = receipt.printedGrandTotal - computed;
    split.reconciliation = delta;
    split.otherTotal += delta;
    distribute(delta, delta < 0 ? "Round Off" : "Adjustment", "adjustment");
  }

  // --- 5. Assemble ----------------------------------------------------------------------------
  split.foodTotal = itemsSubtotal(receipt);
  split.grandTotal = receipt.printedGrandTotal ?? computed;

  for (const key of weightKeys) {
    const participant = session.participants.find((p) => p.id === key);
    const subtotal = subtotals.get(key) ?? 0;
    const charges = chargeTotals.get(key) ?? 0;
    split.participants.push({
      participantId: key,
      name: participant?.name ?? "Removed person",
      colorIndex: participant?.colorIndex ?? 0,
      itemLines: itemLines.get(key) ?? [],
      chargeLines: chargeLines.get(key) ?? [],
      subtotal, chargesTotal: charges, total: subtotal + charges, isUnassignedBucket: false,
    });
  }

  if (unassignedLines.length > 0) {
    const charges = chargeTotals.get(UNASSIGNED_KEY) ?? 0;
    split.unassignedItems = receipt.items.filter((i) => !isAssigned(i));
    split.unassigned = {
      participantId: UNASSIGNED_KEY, name: "Unassigned", colorIndex: 0,
      itemLines: unassignedLines, chargeLines: chargeLines.get(UNASSIGNED_KEY) ?? [],
      subtotal: unassignedSubtotal, chargesTotal: charges, total: unassignedSubtotal + charges, isUnassignedBucket: true,
    };
  }
  return split;
}

function detail(item: ReceiptItem, shareOfQuantity: string | null): string | null {
  const parts: string[] = [];
  if (item.quantity > 1) parts.push(`${item.quantity} × ${formatPaise(item.unitPrice)}`);
  if (shareOfQuantity) parts.push(`${shareOfQuantity} share`);
  return parts.length ? parts.join(" · ") : null;
}
