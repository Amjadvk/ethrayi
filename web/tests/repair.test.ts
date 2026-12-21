import { describe, expect, it } from "vitest";
import { repairReading } from "../src/shared/repair";
import { receiptFrom, type ScanReply } from "../src/shared/scan";
import { computedGrandTotal } from "../src/shared/model";

// Llama 4 Scout's actual reading of the Spice Garden test receipt (2026-10-14): Garlic Naan and
// Coca Cola read ten times too high, and the grand total listed as one more charge.
const llamaReading: ScanReply = {
  restaurant: "Spice Garden Restaurant", billedAt: "2026-10-11T13:05",
  items: [
    { name: "Chicken Dum Biryani", qty: 1, unitPricePaise: 26000, lineTotalPaise: 26000 },
    { name: "Fresh Lime", qty: 1, unitPricePaise: 8000, lineTotalPaise: 8000 },
    { name: "Garlic Naan", qty: 3, unitPricePaise: 6000, lineTotalPaise: 180000 },
    { name: "Coca Cola", qty: 2, unitPricePaise: 5000, lineTotalPaise: 100000 },
  ],
  charges: [
    { kind: "cgst", label: "CGST 2.5%", amountPaise: 1550, includedInPrices: false },
    { kind: "sgst", label: "SGST 2.5%", amountPaise: 1550, includedInPrices: false },
    { kind: "discount", label: "Discount", amountPaise: -5000, includedInPrices: false },
    { kind: "other", label: "Grand Total", amountPaise: 60100, includedInPrices: false },
  ],
  printedSubtotalPaise: 62000, printedTotalPaise: 60100, matches: [],
};

describe("repairing a reading with arithmetic", () => {
  it("fixes the decimal slips and drops the total read as a charge", () => {
    const fixed = repairReading(llamaReading);
    expect(fixed.items.map((i) => i.lineTotalPaise)).toEqual([26000, 8000, 18000, 10000]);
    expect(fixed.charges.map((c) => c.label)).toEqual(["CGST 2.5%", "SGST 2.5%", "Discount"]);
    const receipt = receiptFrom(llamaReading);
    expect(computedGrandTotal(receipt)).toBe(60100);
    expect(receipt.printedGrandTotal).toBe(60100);
    expect(receipt.suspectPrintedTotal).toBeNull();
  });

  it("uses the printed subtotal to decide which figure slipped", () => {
    // Rate read as ₹600 instead of ₹60: the subtotal proves the amount (₹180) is right.
    const fixed = repairReading({ ...llamaReading, charges: [], printedTotalPaise: null, items: [
      { name: "Garlic Naan", qty: 3, unitPricePaise: 60000, lineTotalPaise: 18000 },
      { name: "Lassi", qty: 1, unitPricePaise: 7000, lineTotalPaise: 7000 },
    ], printedSubtotalPaise: 25000 });
    expect(fixed.items[0]).toMatchObject({ unitPricePaise: 6000, lineTotalPaise: 18000 });
  });

  it("rescales a charge only when the bill then adds up exactly", () => {
    const fixed = repairReading({ ...llamaReading, items: llamaReading.items.slice(0, 2), printedSubtotalPaise: 34000, printedTotalPaise: 35700, charges: [
      { kind: "cgst", label: "CGST", amountPaise: 85000, includedInPrices: false }, // ₹8.50 read as ₹850
      { kind: "sgst", label: "SGST", amountPaise: 850, includedInPrices: false },
    ] });
    expect(fixed.charges.map((c) => c.amountPaise)).toEqual([850, 850]);
  });

  it("leaves a reading alone when no exact repair exists", () => {
    const odd = { ...llamaReading, items: [{ name: "Thali", qty: 1, unitPricePaise: 25000, lineTotalPaise: 25000 }], charges: [], printedSubtotalPaise: null, printedTotalPaise: 99900 };
    expect(repairReading(odd)).toEqual(odd);
    expect(receiptFrom(odd).suspectPrintedTotal).toBe(99900); // still flagged, never forced
  });

  it("never touches a reading that already adds up", () => {
    const good = repairReading(llamaReading);
    expect(repairReading(good)).toEqual(good);
  });
});
