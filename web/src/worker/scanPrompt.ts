// The instructions behind "Scan Bill". The model reads the bill and maps people's orders onto its
// lines; the app does all the arithmetic itself (shared/billCalculator.ts).

import type { MatchRequestBody, ScanRequestBody } from "../shared/types";

const KINDS = `"gst" | "cgst" | "sgst" | "igst" | "vat" | "serviceTax" (taxes); "serviceCharge" | "packaging" | "delivery" | "tip"; "discount" (negative); "roundOff" (may be negative); "other"`;

const MATCHING_RULES = `MATCHING ORDERS TO BILL LINES
You also get "orders": what each person said they ordered, each with an "id". For every order, find the bill line it is, and return {"orderId", "itemIndex" (0-based index into your "items"), "confidence" (0 to 1)}.
- Match on meaning, not spelling: bills abbreviate and misspell ("Chk Dum Biryani" is "Chicken Biryani", "TSLS TEA" may be "Normal Tea", "Coke" is "Coca Cola").
- Several orders may point to the same line (two people each ordered a lassi; the bill shows "Lassi x2").
- confidence ≥ 0.8 only when you are sure. 0.5–0.8 when plausible but not certain. Leave an order out entirely when nothing on the bill fits.
- Never invent orders or people. If there are no orders, return "matches": [].`;

export const SCAN_INSTRUCTIONS = `You read Indian restaurant bills for Ethrayi, a bill-splitting app. Reply with ONE JSON object in exactly the format below and nothing else — no prose, no markdown, no code fence.

MONEY
Every amount is an integer number of paise (₹1 = 100 paise): ₹262.50 is 26250, ₹60 is 6000. Never use decimals, strings or currency symbols for amounts.

READING THE BILL
- "items": every food and drink line, in printed order. "name": the dish as printed, cleaned of OCR noise, in Title Case. "qty": the printed quantity (1 if none). "unitPricePaise": the printed rate, or lineTotal ÷ qty if no rate is printed. "lineTotalPaise": the printed line amount. Watch for misplaced decimals: a ₹7.50 tax is never ₹750 — check every figure against the others.
- "charges": everything that is not a dish, with "kind" one of ${KINDS}. "label": as printed (e.g. "CGST 2.5%"). Discounts and cashback are negative.
- "includedInPrices": true only for tax lines printed as a disclosure when the menu prices already contain the tax (the grand total equals the items subtotal). Otherwise false.
- "printedSubtotalPaise": the food subtotal if printed, else null. "printedTotalPaise": the grand total / net payable as printed, else null.
- "restaurant": the restaurant name as printed, else null. "billedAt": the printed date and time as "YYYY-MM-DDTHH:MM", else null. Dates are day-first: 01/08/2026 is 1 August 2026.
- Do not compute splits or totals per person. Just read.

${MATCHING_RULES}

FORMAT
{"restaurant": string|null, "billedAt": string|null,
 "items": [{"name": string, "qty": integer, "unitPricePaise": integer, "lineTotalPaise": integer}],
 "charges": [{"kind": string, "label": string, "amountPaise": integer, "includedInPrices": boolean}],
 "printedSubtotalPaise": integer|null, "printedTotalPaise": integer|null,
 "matches": [{"orderId": string, "itemIndex": integer, "confidence": number}]}`;

export const MATCH_INSTRUCTIONS = `You match what people ordered to the lines of a restaurant bill for Ethrayi, a bill-splitting app. Reply with ONE JSON object and nothing else: {"matches": [{"orderId": string, "itemIndex": integer, "confidence": number}]}.
"items" are the bill lines with their "index". ${MATCHING_RULES.split("\n").slice(1).join("\n")}`;

export function scanRequestText(body: ScanRequestBody): string {
  const orders = JSON.stringify(body.orders.map((o) => ({ id: o.id, person: o.person, dish: o.dish, quantity: o.quantity })));
  const source = body.text?.trim()
    ? `The bill, typed or pasted by the user:\n"""\n${body.text.trim()}\n"""`
    : "The bill photo is attached.";
  return `${source}\n\norders: ${orders}`;
}

export function matchRequestText(body: MatchRequestBody): string {
  return `items: ${JSON.stringify(body.items)}\n\norders: ${JSON.stringify(body.orders)}`;
}

const int = { type: "integer" } as const;
const nullableInt = { type: ["integer", "null"] } as const;
const str = { type: "string" } as const;
const strict = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

const MATCHES = { type: "array", items: strict({ orderId: str, itemIndex: int, confidence: { type: "number" } }) };

export const SCAN_SCHEMA = strict({
  restaurant: { type: ["string", "null"] },
  billedAt: { type: ["string", "null"] },
  items: { type: "array", items: strict({ name: str, qty: int, unitPricePaise: int, lineTotalPaise: int }) },
  charges: { type: "array", items: strict({
    kind: { type: "string", enum: ["gst", "cgst", "sgst", "igst", "vat", "serviceCharge", "serviceTax", "packaging", "delivery", "tip", "discount", "roundOff", "other"] },
    label: str, amountPaise: int, includedInPrices: { type: "boolean" },
  }) },
  printedSubtotalPaise: nullableInt,
  printedTotalPaise: nullableInt,
  matches: MATCHES,
});

export const MATCH_SCHEMA = strict({ matches: MATCHES });
