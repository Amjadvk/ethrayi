import { describe, expect, it } from "vitest";
import { allocate } from "../src/shared/allocator";
import { isBalanced, splitSession } from "../src/shared/billCalculator";
import { defaultTitle, mealName, printedHour } from "../src/shared/meal";
import { editablePaise, formatPaise, parsePaise } from "../src/shared/money";
import { displayTitle, newItem, newSession, uid, type BillSession, type Participant, type Receipt } from "../src/shared/model";
import { applyMatches, installReceipt, parseMatches, parseScanReply, receiptFrom, ScanParseError, type ScanReply } from "../src/shared/scan";
import { summaryText } from "../src/shared/summaryText";

// Same cases as Tests/main.swift in the iOS app.

describe("allocator", () => {
  it("is exact for every amount and weight set", () => {
    for (const amount of [0, 1, 7, 99, 270_00, 1_00, -450, -1, 33_33])
      for (const weights of [[500_00, 250_00, 750_00], [1, 1, 1], [1], [0, 0], [3, 0, 1], [1, 2, 3, 4, 5, 6, 7]])
        expect(allocate(amount, weights).reduce((a, b) => a + b, 0)).toBe(amount);
  });
  it("matches the worked examples", () => {
    expect(allocate(270_00, [500_00, 250_00, 750_00])).toEqual([90_00, 45_00, 135_00]);
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });
});

describe("money", () => {
  it("parses and formats like Money.swift", () => {
    expect(parsePaise("₹1,234.50")).toBe(123450);
    expect(parsePaise("260")).toBe(26000);
    expect(parsePaise("Rs. 60.00")).toBe(6000);
    expect(parsePaise("no digits")).toBeNull();
    expect(formatPaise(41900)).toBe("₹419");
    expect(formatPaise(123456)).toBe("₹1,234.56");
    expect(formatPaise(-5000)).toBe("-₹50");
    expect(formatPaise(12345678_90)).toBe("₹1,23,45,678.90");
    expect(editablePaise(26250)).toBe("262.50");
    expect(editablePaise(26000)).toBe("260");
  });
  it("names meals from the bill's clock", () => {
    expect(mealName(11)).toBe("Lunch");
    expect(mealName(17)).toBe("Evening Tea");
    expect(mealName(2)).toBe("Dinner");
    expect(defaultTitle(22)).toBe("Late Night");
    expect(printedHour("2026-08-01T11:31")).toBe(11);
  });
});

// --- The spec example, as the bill reader returns it ---------------------------------------------

const rahul: Participant = { id: "r", personId: null, name: "Rahul", colorIndex: 0 };
const sarah: Participant = { id: "s", personId: null, name: "Sarah", colorIndex: 1 };
const amjad: Participant = { id: "a", personId: null, name: "Amjad", colorIndex: 2 };

/** SPICE GARDEN — ₹1170 food, CGST/SGST 29.25, service 58.50, discount 50, total ₹1237. */
function spiceGardenReply(matches = true): ScanReply {
  return {
    restaurant: "SPICE GARDEN RESTAURANT", billedAt: null,
    items: [
      { name: "Chicken Dum Biryani", qty: 1, unitPricePaise: 26000, lineTotalPaise: 26000 },
      { name: "Fresh Lime", qty: 1, unitPricePaise: 8000, lineTotalPaise: 8000 },
      { name: "Vegetable Fried Rice", qty: 1, unitPricePaise: 21000, lineTotalPaise: 21000 },
      { name: "Butter Chicken Curry", qty: 1, unitPricePaise: 34000, lineTotalPaise: 34000 },
      { name: "Garlic Naan", qty: 3, unitPricePaise: 6000, lineTotalPaise: 18000 },
      { name: "Coca Cola", qty: 2, unitPricePaise: 5000, lineTotalPaise: 10000 },
    ],
    charges: [
      { kind: "cgst", label: "CGST 2.5%", amountPaise: 2925, includedInPrices: false },
      { kind: "sgst", label: "SGST 2.5%", amountPaise: 2925, includedInPrices: false },
      { kind: "serviceCharge", label: "Service Charge", amountPaise: 5850, includedInPrices: false },
      { kind: "discount", label: "Discount", amountPaise: -5000, includedInPrices: false },
    ],
    printedSubtotalPaise: 117000, printedTotalPaise: 123700,
    matches: matches ? [
      { orderId: "o1", itemIndex: 0, confidence: 0.95 }, { orderId: "o2", itemIndex: 1, confidence: 0.9 },
      { orderId: "o3", itemIndex: 2, confidence: 0.95 }, { orderId: "o4", itemIndex: 3, confidence: 0.92 },
      { orderId: "o5", itemIndex: 4, confidence: 0.99 }, { orderId: "o6", itemIndex: 5, confidence: 0.85 },
    ] : [],
  };
}

function officeLunch(): BillSession {
  const session = newSession("Office Lunch", [rahul, sarah, amjad]);
  session.preOrders = [
    { id: "o1", participantId: "r", name: "Chicken Biryani", quantity: 1 },
    { id: "o2", participantId: "r", name: "Lime Juice", quantity: 1 },
    { id: "o3", participantId: "s", name: "Veg Fried Rice", quantity: 1 },
    { id: "o4", participantId: "a", name: "Butter Chicken", quantity: 1 },
    { id: "o5", participantId: "a", name: "Garlic Naan", quantity: 3 },
    { id: "o6", participantId: "a", name: "Coke", quantity: 2 },
  ];
  const reply = spiceGardenReply();
  return installReceipt(session, receiptFrom(reply), reply.matches).session;
}

describe("end-to-end split (spec example)", () => {
  it("assigns every line from the matches and sums to the printed ₹1237", () => {
    const session = officeLunch();
    expect(session.receipt!.items.every((i) => Object.keys(i.shares).length > 0)).toBe(true);
    const split = splitSession(session);
    expect(split.unassigned).toBeNull();
    expect(isBalanced(split)).toBe(true);
    expect(split.participants.reduce((t, p) => t + p.total, 0)).toBe(123700);
    expect(split.participants.find((p) => p.name === "Rahul")!.subtotal).toBe(34000);
    expect(split.participants.find((p) => p.name === "Amjad")!.subtotal).toBe(62000);
  });

  it("weights a match by how many the person ordered", () => {
    const naan = officeLunch().receipt!.items[4]!;
    expect(naan.shares).toEqual({ a: 3 });
  });

  it("keeps unassigned items reconciled", () => {
    const session = officeLunch();
    session.receipt!.items[4]!.shares = {};
    const split = splitSession(session);
    expect(split.unassigned).not.toBeNull();
    expect(isBalanced(split)).toBe(true);
  });

  it("splits a shared dish evenly", () => {
    const session = officeLunch();
    session.receipt!.items[0]!.shares = { r: 1, s: 1 };
    const split = splitSession(session);
    expect(isBalanced(split)).toBe(true);
    expect(split.participants.find((p) => p.name === "Rahul")!.itemLines.some((l) => l.amount === 13000)).toBe(true);
    expect(split.participants.find((p) => p.name === "Sarah")!.itemLines.some((l) => l.amount === 13000)).toBe(true);
  });

  it("writes a text summary with everyone and the total", () => {
    const session = officeLunch();
    const text = summaryText(session, splitSession(session));
    expect(text).toContain("Rahul — ");
    expect(text).toContain("Grand total: ₹1,237");
  });
});

describe("receipt-first flow", () => {
  it("never invents placeholder people, and leaves everything unassigned", () => {
    const reply = spiceGardenReply(false);
    const { session, needsConfirmation } = installReceipt(newSession("Dinner", []), receiptFrom(reply), []);
    expect(session.participants).toEqual([]);
    expect(needsConfirmation).toEqual([]);
    expect(splitSession(session).unassigned!.total).toBe(123700);
  });

  it("names a split from the bill's clock, not the scanner's", () => {
    const reply = { ...spiceGardenReply(false), billedAt: "2026-08-01T11:31" };
    const { session } = installReceipt({ ...newSession("Dinner", []), createdAt: new Date(2026, 7, 1, 21, 0).getTime() }, receiptFrom(reply), []);
    expect(displayTitle(session)).toBe("Lunch");
  });

  it("keeps assignments for identical lines on a rescan", () => {
    const first = officeLunch();
    const again = installReceipt({ ...first, preOrders: [] }, receiptFrom(spiceGardenReply(false)), []).session;
    expect(again.receipt!.items[4]!.shares).toEqual({ a: 3 });
  });
});

describe("matching", () => {
  const base = () => receiptFrom(spiceGardenReply(false));
  const orders = [{ id: "o1", participantId: "r", name: "Biryani", quantity: 1 }, { id: "o2", participantId: "s", name: "Lassi", quantity: 1 }];

  it("assigns confident matches, flags middling ones, ignores weak ones", () => {
    const receipt = base();
    const result = applyMatches(receipt, orders, [
      { orderId: "o1", itemIndex: 0, confidence: 0.9 },
      { orderId: "o2", itemIndex: 1, confidence: 0.6 },
    ]);
    expect(receipt.items[0]!.shares).toEqual({ r: 1 });
    expect(receipt.items[0]!.needsConfirmation).toBe(false);
    expect(receipt.items[1]!.shares).toEqual({ s: 1 });
    expect(receipt.items[1]!.needsConfirmation).toBe(true);
    expect(result.needsConfirmation.map((s) => s.preOrderName)).toEqual(["Lassi"]);

    const weak = base();
    applyMatches(weak, orders, [{ orderId: "o1", itemIndex: 0, confidence: 0.3 }]);
    expect(weak.items[0]!.shares).toEqual({});
  });

  it("lets two people share one line, and ignores bad indexes and unknown orders", () => {
    const receipt = base();
    applyMatches(receipt, orders, [
      { orderId: "o1", itemIndex: 5, confidence: 0.9 }, { orderId: "o2", itemIndex: 5, confidence: 0.9 },
      { orderId: "o1", itemIndex: 99, confidence: 0.9 }, { orderId: "nope", itemIndex: 0, confidence: 1 },
    ]);
    expect(receipt.items[5]!.shares).toEqual({ r: 1, s: 1 });
    expect(receipt.items[0]!.shares).toEqual({});
  });

  it("never overrides a line the user already decided", () => {
    const receipt = base();
    receipt.items[0]!.isConfirmed = true;
    applyMatches(receipt, orders, [{ orderId: "o1", itemIndex: 0, confidence: 1 }]);
    expect(receipt.items[0]!.shares).toEqual({});
  });
});

describe("tax inclusion and the printed total", () => {
  // TEA STOP-style bill: menu prices already include GST, so the total equals the items.
  const teaStop = (printed: number | null): Receipt => receiptFrom({
    restaurant: "TEA STOP", billedAt: null, matches: [], printedSubtotalPaise: null, printedTotalPaise: printed,
    items: [{ name: "Normal Tea", qty: 2, unitPricePaise: 2000, lineTotalPaise: 4000 }, { name: "Samosa", qty: 3, unitPricePaise: 1500, lineTotalPaise: 4500 }],
    charges: [{ kind: "cgst", label: "CGST", amountPaise: 202, includedInPrices: false }, { kind: "sgst", label: "SGST", amountPaise: 202, includedInPrices: false }],
  });

  it("detects tax already inside the prices", () => {
    const receipt = teaStop(8500);
    expect(receipt.charges.every((c) => c.isIncludedInPrices)).toBe(true);
    const session = installReceipt(newSession("Tea", [rahul]), receipt, []).session;
    session.receipt!.items.forEach((i) => (i.shares = { r: 1 }));
    const split = splitSession(session);
    expect(split.grandTotal).toBe(8500);
    expect(split.includedTaxTotal).toBe(404);
    expect(isBalanced(split)).toBe(true);
  });

  it("detects tax charged on top", () => {
    expect(teaStop(8904).charges.every((c) => !c.isIncludedInPrices)).toBe(true);
  });

  it("reconciles restaurant rounding openly, distributing it", () => {
    const receipt = teaStop(8900); // 89.04 rounded to 89.00
    expect(receipt.printedGrandTotal).toBe(8900);
    const session = installReceipt(newSession("Tea", [rahul, sarah]), receipt, []).session;
    session.receipt!.items[0]!.shares = { r: 1 };
    session.receipt!.items[1]!.shares = { s: 1 };
    const split = splitSession(session);
    expect(split.reconciliation).toBe(-4);
    expect(split.participants.reduce((t, p) => t + p.total, 0)).toBe(8900);
  });

  it("refuses a printed total rounding can't explain, keeping it for the warning", () => {
    const receipt = teaStop(98904); // a misread digit
    expect(receipt.printedGrandTotal).toBeNull();
    expect(receipt.suspectPrintedTotal).toBe(98904);
  });
});

describe("rounding fairness", () => {
  // Ithappiris, 15 Oct 2026: Sanu and Ryan had the same food but were charged ₹130.01 and ₹129.99,
  // because each charge was rounded on its own and the spare paise always went to the earlier name.
  it("gives equal food an equal total, and keeps whole-rupee shares whole", () => {
    const people: Participant[] = [
      { id: "a", personId: null, name: "You", colorIndex: 0 }, { id: "s", personId: null, name: "Sanu", colorIndex: 1 },
      { id: "d", personId: null, name: "Divin", colorIndex: 2 }, { id: "y", personId: null, name: "Ryan", colorIndex: 3 },
    ];
    const receipt = receiptFrom({
      restaurant: "Ithappiris", billedAt: null, matches: [], printedSubtotalPaise: null, printedTotalPaise: 56000,
      items: [
        { name: "Meals", qty: 1, unitPricePaise: 14286, lineTotalPaise: 14286 },
        { name: "Biryani", qty: 1, unitPricePaise: 12381, lineTotalPaise: 12381 },
        { name: "Parotta", qty: 2, unitPricePaise: 7143, lineTotalPaise: 14286 },
        { name: "Fried Rice", qty: 1, unitPricePaise: 12381, lineTotalPaise: 12381 },
      ],
      charges: [{ kind: "cgst", label: "CGST", amountPaise: 1331, includedInPrices: false }, { kind: "sgst", label: "SGST", amountPaise: 1330, includedInPrices: false }],
    });
    const session = installReceipt(newSession("Lunch", people), receipt, []).session;
    ["a", "s", "d", "y"].forEach((id, i) => (session.receipt!.items[i]!.shares = { [id]: 1 }));
    const split = splitSession(session);
    expect(split.participants.map((p) => p.total)).toEqual([15000, 13000, 15000, 13000]);
    expect(isBalanced(split)).toBe(true);
    // Each charge is still shared out to exactly its own amount.
    for (const label of ["CGST", "SGST"]) {
      const lines = split.participants.flatMap((p) => p.chargeLines.filter((l) => l.title === label));
      expect(lines.reduce((t, l) => t + l.amount, 0)).toBe(receipt.charges.find((c) => c.label === label)!.amount);
    }
  });
});

describe("reading replies", () => {
  it("cleans up what comes back", () => {
    const reply = parseScanReply("```json\n" + JSON.stringify({
      restaurant: " Paragon ", billedAt: "2026-10-02T20:15:00",
      items: [{ name: "Biryani", qty: 2, lineTotalPaise: 52000 }, { name: "", qty: 1, lineTotalPaise: 100 }],
      charges: [{ kind: "weird", amountPaise: 500 }],
      printedTotalPaise: 52500.4, matches: [{ orderId: "x", itemIndex: 0, confidence: 7 }, { orderId: 1, itemIndex: 0 }],
    }) + "\n```");
    expect(reply.restaurant).toBe("Paragon");
    expect(reply.billedAt).toBe("2026-10-02T20:15");
    expect(reply.items).toEqual([{ name: "Biryani", qty: 2, unitPricePaise: 26000, lineTotalPaise: 52000 }]);
    expect(reply.charges[0]).toEqual({ kind: "other", label: "Other Charge", amountPaise: 500, includedInPrices: false });
    expect(reply.printedTotalPaise).toBe(52500);
    expect(reply.matches).toEqual([{ orderId: "x", itemIndex: 0, confidence: 1 }]);
  });

  it("rejects replies that aren't a bill", () => {
    expect(() => parseScanReply("Sorry, I can't read that.")).toThrow(ScanParseError);
    expect(() => parseScanReply("{ nope }")).toThrow(ScanParseError);
  });

  it("reads match-only replies", () => {
    expect(parseMatches('{"matches":[{"orderId":"a","itemIndex":2,"confidence":0.7}]}')).toEqual([{ orderId: "a", itemIndex: 2, confidence: 0.7 }]);
    expect(parseMatches("garbage")).toEqual([]);
  });
});

describe("fuzz: random bills always reconcile", () => {
  it("balances 400 random bills", () => {
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let trial = 0; trial < 400; trial++) {
      const people: Participant[] = Array.from({ length: 1 + rand(6) }, (_, i) => ({ id: uid(), personId: null, name: `P${i}`, colorIndex: i }));
      const session = newSession(`Fuzz ${trial}`, people);
      const items = Array.from({ length: 1 + rand(12) }, (_, index) => {
        const quantity = 1 + rand(4), unit = 1 + rand(99_999);
        const item = newItem({ name: `Item ${index}`, quantity, unitPrice: unit, lineTotal: unit * quantity });
        if (rand(2)) for (const p of people) if (rand(2)) item.shares[p.id] = 1 + rand(3);
        return item;
      });
      const receipt: Receipt = {
        restaurantName: null, items, rawText: "", scannedAt: 0, billedAt: null, printedSubtotal: null, suspectPrintedTotal: null, printedGrandTotal: null,
        charges: [
          { id: uid(), kind: "cgst", label: "CGST", amount: rand(10_000), isIncludedInPrices: false },
          { id: uid(), kind: "sgst", label: "SGST", amount: rand(10_000), isIncludedInPrices: false },
          { id: uid(), kind: "serviceCharge", label: "Service", amount: rand(10_000), isIncludedInPrices: false },
          { id: uid(), kind: "discount", label: "Discount", amount: -rand(5_000), isIncludedInPrices: false },
        ],
      };
      if (rand(2)) receipt.printedGrandTotal = items.reduce((t, i) => t + i.lineTotal, 0) + receipt.charges.reduce((t, c) => t + c.amount, 0) + rand(199) - 99;
      session.receipt = receipt;
      expect(isBalanced(splitSession(session)), `trial ${trial}`).toBe(true);
    }
  });

  it("is deterministic regardless of share key order", () => {
    const a = officeLunch();
    a.receipt!.items[0]!.shares = { r: 1, s: 1, a: 1 };
    const b = structuredClone(a);
    b.receipt!.items[0]!.shares = { a: 1, s: 1, r: 1 };
    expect(splitSession(a)).toEqual(splitSession(b));
  });
});
