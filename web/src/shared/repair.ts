// Proving a reading with arithmetic, as the iOS parser does (ReceiptParser.solveRow / reconcile).
//
// Any reader, Gemini or the Llama backup, can slip a decimal (₹180 read as ₹1,800) or list the
// grand total as if it were one more charge. Nothing here knows about printers or keywords: every
// repair is accepted only when the bill's own numbers then agree exactly.

import type { ScanReply, ScannedCharge, ScannedItem } from "./scan";

const SCALES = [10, 100] as const;
const sum = (values: number[]) => values.reduce((t, v) => t + v, 0);

/** The ways one line can be read so that quantity × rate = amount, the line's own figures first. */
function lineReadings(item: ScannedItem): ScannedItem[] {
  const { qty, unitPricePaise: unit, lineTotalPaise: line } = item;
  if (qty * unit === line || unit <= 0 || line <= 0) return [item];
  const options: ScannedItem[] = [item];
  for (const s of SCALES) {
    // The amount slipped (₹180 read as ₹1,800), or the rate did.
    if (line % s === 0 && qty * unit === line / s) options.push({ ...item, lineTotalPaise: line / s });
    if (qty * unit * s === line) options.push({ ...item, lineTotalPaise: qty * unit });
    if (unit % s === 0 && qty * (unit / s) === line) options.push({ ...item, unitPricePaise: unit / s });
    if (qty * unit === line * s) options.push({ ...item, lineTotalPaise: qty * unit });
  }
  return options;
}

/** Picks one reading per line. With a printed subtotal, the combination that hits it exactly (fewest
 *  changes) wins; without one, each line takes the reading where quantity × rate = amount. */
function repairItems(items: ScannedItem[], subtotal: number | null): ScannedItem[] {
  const choices = items.map(lineReadings);
  const unsure = choices.map((c, i) => (c.length > 1 ? i : -1)).filter((i) => i >= 0);
  if (unsure.length === 0) return items;
  const consistent = (i: number) => choices[i]!.find((c) => c.qty * c.unitPricePaise === c.lineTotalPaise) ?? choices[i]![0]!;

  if (subtotal !== null && unsure.length <= 10) {
    // Cost: a line that still disagrees with itself counts far more than a change. So among the
    // combinations that hit the printed subtotal, self-consistent lines win, then fewest changes.
    const selfConsistent = (c: ScannedItem) => c.qty * c.unitPricePaise === c.lineTotalPaise;
    let best: { picked: ScannedItem[]; cost: number } | null = null;
    const walk = (k: number, picked: ScannedItem[], cost: number) => {
      if (best && cost >= best.cost) return;
      if (k === unsure.length) {
        const full = items.map((it, i) => (unsure.includes(i) ? picked[unsure.indexOf(i)]! : it));
        if (sum(full.map((i) => i.lineTotalPaise)) === subtotal) best = { picked: full, cost };
        return;
      }
      choices[unsure[k]!]!.forEach((c, n) => walk(k + 1, [...picked, c], cost + (selfConsistent(c) ? 0 : 100) + (n === 0 ? 0 : 1)));
    };
    walk(0, [], 0);
    if (best) return (best as { picked: ScannedItem[] }).picked;
  }
  return items.map((it, i) => (unsure.includes(i) ? consistent(i) : it));
}

/** A "charge" equal to the bill's own total or subtotal is that total, read as one more line. */
function dropTotalsReadAsCharges(charges: ScannedCharge[], items: number, subtotal: number | null, total: number | null): ScannedCharge[] {
  const totals = new Set([items, subtotal, total].filter((v): v is number => v !== null && v > 0));
  return charges.filter((c) => !(c.amountPaise > 0 && totals.has(Math.abs(c.amountPaise)) && c.kind !== "discount"));
}

/** Rescales charges by 1/10 or 1/100 when that, and only that, makes the bill add up to its printed
 *  total. Both tax treatments are tried (on top of the prices, or already inside them). */
function repairCharges(charges: ScannedCharge[], items: number, total: number | null): ScannedCharge[] {
  if (total === null || charges.length === 0 || charges.length > 6) return charges;
  const isTax = (c: ScannedCharge) => ["gst", "cgst", "sgst", "igst", "vat", "serviceTax"].includes(c.kind);
  const adds = (cs: ScannedCharge[], inclusive: boolean) => items + sum(cs.filter((c) => !(inclusive && isTax(c))).map((c) => c.amountPaise));
  if (adds(charges, false) === total || adds(charges, true) === total) return charges;

  let best: { charges: ScannedCharge[]; changes: number } | null = null;
  const options = charges.map((c) => [c, ...SCALES.filter((s) => c.amountPaise % s === 0 && c.amountPaise / s !== 0).map((s) => ({ ...c, amountPaise: c.amountPaise / s }))]);
  const walk = (k: number, picked: ScannedCharge[], changes: number) => {
    if (best && changes >= best.changes) return;
    if (k === options.length) {
      if (adds(picked, false) === total || adds(picked, true) === total) best = { charges: picked, changes };
      return;
    }
    options[k]!.forEach((c, n) => walk(k + 1, [...picked, c], changes + (n === 0 ? 0 : 1)));
  };
  walk(0, [], 0);
  return best ? (best as { charges: ScannedCharge[] }).charges : charges;
}

/** The reading, with every slip that the bill's own arithmetic can prove fixed. What still doesn't
 *  add up afterwards is left as read, and flagged later as a suspect total — never forced. */
export function repairReading(reply: ScanReply): ScanReply {
  const items = repairItems(reply.items, reply.printedSubtotalPaise);
  const itemsTotal = sum(items.map((i) => i.lineTotalPaise));
  const kept = dropTotalsReadAsCharges(reply.charges, itemsTotal, reply.printedSubtotalPaise, reply.printedTotalPaise);
  const charges = repairCharges(kept, itemsTotal, reply.printedTotalPaise);
  return { ...reply, items, charges };
}
