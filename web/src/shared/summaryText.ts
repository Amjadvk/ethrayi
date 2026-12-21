// Port of SummaryFormatter: plain text, ready to paste into any chat app.

import type { BillSplit } from "./billCalculator";
import { formatPaise } from "./money";
import { displayTitle, type BillSession } from "./model";

export function summaryText(session: BillSession, split: BillSplit): string {
  const lines: string[] = [displayTitle(session)];
  if (session.receipt?.restaurantName) lines.push(session.receipt.restaurantName);
  lines.push("");
  for (const bill of split.participants) {
    lines.push(`${bill.name} — ${formatPaise(bill.total)}`);
    for (const line of [...bill.itemLines, ...bill.chargeLines]) lines.push(`  • ${line.title} ${formatPaise(line.amount)}`);
    lines.push("");
  }
  if (split.unassigned) {
    lines.push(`Unassigned — ${formatPaise(split.unassigned.total)}`);
    for (const line of split.unassigned.itemLines) lines.push(`  • ${line.title} ${formatPaise(line.amount)}`);
    lines.push("");
  }
  lines.push(`Grand total: ${formatPaise(split.grandTotal)}`, "Split with Ethrayi");
  return lines.join("\n");
}
