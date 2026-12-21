// Ethrayi as a ChatGPT plugin (custom MCP server, streamable HTTP, stateless).
//
// ChatGPT does what it's good at — reading the bill photo and understanding "Sara and I shared the
// biryani" — on the user's own ChatGPT plan. Ethrayi does the money: the same billCalculator the
// web app uses, so every split still sums to the bill to the paisa. Nothing is stored.

import { Hono } from "hono";
import { splitSession, isBalanced, type BillSplit, type BreakdownLine } from "../shared/billCalculator";
import { formatPaise, parsePaise } from "../shared/money";
import { CHARGE_KINDS, displayTitle, displayVenue, newSession, occurredLabel, uid, type ChargeKind, type Participant } from "../shared/model";
import { receiptFrom } from "../shared/scan";
import { summaryText } from "../shared/summaryText";
import type { AppEnv } from "./env";
import { WIDGET_HTML } from "./mcpWidget";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const WIDGET_URI = "ui://ethrayi/split-v2.html"; // bump when the card's HTML changes: ChatGPT caches it

const INSTRUCTIONS = `Ethrayi splits Indian restaurant bills between friends, exactly.

Workflow:
1. Read the bill (usually a photo): every food and drink line with its printed quantity and printed line amount, every tax/charge/discount line, and the printed grand total. Copy amounts exactly as printed, as strings like "262.50".
2. Work out who had what from the conversation. If it isn't clear, ask the user once, briefly, listing the dishes. Shared dishes list every sharer. Dishes nobody claims can be left with an empty sharedBy — Ethrayi shows them as Unassigned.
3. Call split_bill. Never do the split arithmetic yourself: Ethrayi distributes taxes, service charge and discounts in proportion to each person's food and guarantees the totals add up to the bill.
4. If split_bill reports problems (unknown person, unreadable amount), fix the arguments and call it again.
5. Then call show_split with exactly the same arguments to show the receipt card, and add a one-line summary of who owes what.
For corrections ("Arun didn't have the lassi"), call split_bill and show_split again with the full corrected arguments.`;

const amount = { type: "string", description: "Rupees exactly as printed, e.g. \"262.50\" or \"60\". Discounts negative, e.g. \"-50.00\"." };
const BILL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["people", "items"],
  properties: {
    restaurant: { type: ["string", "null"], description: "Restaurant name as printed." },
    billedAt: { type: ["string", "null"], description: "Printed date and time as YYYY-MM-DDTHH:MM (bills are day-first: 01/08/2026 is 1 August)." },
    people: { type: "array", minItems: 1, items: { type: "string" }, description: "Everyone at the table, by name." },
    items: {
      type: "array", minItems: 1, description: "Every food and drink line on the bill, in printed order.",
      items: {
        type: "object", additionalProperties: false, required: ["name", "quantity", "amount", "sharedBy"],
        properties: {
          name: { type: "string" },
          quantity: { type: "integer", minimum: 1 },
          amount: { ...amount, description: "The printed line amount (for the whole quantity)." },
          sharedBy: {
            type: "array", description: "Who had it. Several people = shared. Empty = nobody claimed it yet.",
            items: { type: "object", additionalProperties: false, required: ["person"], properties: {
              person: { type: "string", description: "One of people." },
              weight: { type: "integer", minimum: 1, description: "Share weight, default 1. 2 = had twice as much." },
            } },
          },
        },
      },
    },
    charges: {
      type: "array", description: "Taxes, service charge, packaging, discounts, round-off.",
      items: {
        type: "object", additionalProperties: false, required: ["label", "kind", "amount"],
        properties: {
          label: { type: "string", description: "As printed, e.g. \"CGST 2.5%\"." },
          kind: { type: "string", enum: [...CHARGE_KINDS] },
          amount,
          includedInPrices: { type: "boolean", description: "True only for tax printed as a disclosure when menu prices already include it." },
        },
      },
    },
    printedTotal: { ...amount, type: ["string", "null"], description: "The grand total / net payable as printed." },
  },
} as const;

const TOOLS = [
  {
    name: "split_bill",
    title: "Split a bill",
    description: "Splits a restaurant bill exactly between people. Taxes, service charges and discounts are shared in proportion to each person's food; the result always adds up to the bill. Returns each person's total and breakdown. Call this before show_split.",
    inputSchema: BILL_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  },
  {
    name: "show_split",
    title: "Show the split",
    description: "Shows the split as a receipt card. Always call split_bill first, then call this with exactly the same arguments.",
    inputSchema: BILL_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: {
      ui: { resourceUri: WIDGET_URI },
      "openai/outputTemplate": WIDGET_URI,
      "openai/toolInvocation/invoking": "Printing the split…",
      "openai/toolInvocation/invoked": "Split ready",
    },
  },
];

class BillInputError extends Error {}

interface BillArgs {
  restaurant?: string | null; billedAt?: string | null; people?: unknown; items?: unknown; charges?: unknown; printedTotal?: string | null;
}

/** Turns the model's reading of the bill into an exact split. Throws BillInputError with every problem at once. */
export function computeSplit(args: BillArgs) {
  const problems: string[] = [];
  const money = (raw: unknown, where: string): number => {
    const paise = typeof raw === "number" ? parsePaise(String(raw)) : typeof raw === "string" ? parsePaise(raw) : null;
    if (paise === null) { problems.push(`${where}: "${String(raw)}" isn't an amount.`); return 0; }
    return paise;
  };

  const names = Array.isArray(args.people) ? args.people.map((p) => String(p).trim().replace(/\s+/g, " ")).filter(Boolean) : [];
  const unique = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
  if (unique.length === 0) problems.push("people: list at least one person.");
  const participants: Participant[] = unique.map((name, i) => ({ id: uid(), personId: null, name, colorIndex: i % 8 }));
  const byName = new Map(participants.map((p) => [p.name.toLowerCase(), p]));

  const rawItems = Array.isArray(args.items) ? (args.items as any[]) : [];
  if (rawItems.length === 0) problems.push("items: list every dish on the bill.");
  const items = rawItems.map((item, i) => {
    const quantity = Math.max(1, Math.trunc(Number(item?.quantity) || 1));
    const lineTotal = money(item?.amount, `items[${i}] (${item?.name ?? "?"})`);
    return { name: String(item?.name ?? `Item ${i + 1}`).trim(), qty: quantity, unitPricePaise: Math.round(lineTotal / quantity), lineTotalPaise: lineTotal };
  });
  const charges = (Array.isArray(args.charges) ? (args.charges as any[]) : []).map((c, i) => ({
    kind: (CHARGE_KINDS as readonly string[]).includes(c?.kind) ? (c.kind as ChargeKind) : "other",
    label: String(c?.label ?? "Charge").trim() || "Charge",
    amountPaise: money(c?.amount, `charges[${i}] (${c?.label ?? "?"})`),
    includedInPrices: c?.includedInPrices === true,
  }));
  const printed = args.printedTotal == null || args.printedTotal === "" ? null : money(args.printedTotal, "printedTotal");

  const receipt = receiptFrom({
    restaurant: args.restaurant?.trim() || null,
    billedAt: typeof args.billedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(args.billedAt) ? args.billedAt.slice(0, 16) : null,
    items, charges, printedSubtotalPaise: null, printedTotalPaise: printed, matches: [],
  });

  rawItems.forEach((item, i) => {
    const target = receipt.items[i];
    if (!target) return;
    for (const share of Array.isArray(item?.sharedBy) ? item.sharedBy : []) {
      const who = byName.get(String(share?.person ?? "").trim().replace(/\s+/g, " ").toLowerCase());
      if (!who) { problems.push(`items[${i}] (${target.name}): "${share?.person}" isn't in people (${unique.join(", ")}).`); continue; }
      target.shares[who.id] = (target.shares[who.id] ?? 0) + Math.max(1, Math.trunc(Number(share?.weight) || 1));
    }
  });

  if (problems.length) throw new BillInputError(problems.join("\n"));

  const session = { ...newSession("Split", participants), receipt };
  const split = splitSession(session);
  return { session, split, view: viewOf(session, split) };
}

function viewOf(session: ReturnType<typeof newSession>, split: BillSplit) {
  const line = (l: BreakdownLine) => ({ title: l.title, detail: l.detail, amount: l.amount, text: formatPaise(l.amount), role: l.role });
  const warnings: string[] = [];
  const receipt = session.receipt!;
  if (receipt.suspectPrintedTotal !== null) {
    warnings.push(`The printed total (${formatPaise(receipt.suspectPrintedTotal)}) doesn't match the lines read, so the lines were used. Check the amounts against the bill.`);
  }
  if (split.unassigned) warnings.push(`${split.unassignedItems.length} item(s) nobody claimed: ${split.unassignedItems.map((i) => i.name).join(", ")}.`);
  return {
    venue: displayVenue(session),
    meal: displayTitle(session),
    when: occurredLabel(session),
    people: split.participants.map((b) => ({
      name: b.name, colorIndex: b.colorIndex, total: b.total, totalText: formatPaise(b.total),
      food: b.subtotal, charges: b.chargesTotal, items: b.itemLines.map(line), chargeLines: b.chargeLines.map(line),
    })),
    unassigned: split.unassigned && {
      total: split.unassigned.total, totalText: formatPaise(split.unassigned.total),
      items: split.unassigned.itemLines.map(line), chargeLines: split.unassigned.chargeLines.map(line),
    },
    overview: {
      food: split.foodTotal, taxes: split.taxTotal, includedTax: split.includedTaxTotal, service: split.serviceTotal,
      discounts: split.discountTotal, adjustments: split.otherTotal, grandTotal: split.grandTotal,
      grandTotalText: formatPaise(split.grandTotal), printedTotal: split.printedGrandTotal, reconciliation: split.reconciliation,
    },
    balanced: isBalanced(split),
    warnings,
  };
}

// --- JSON-RPC over streamable HTTP ---------------------------------------------------------------

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: any };
const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const err = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function handle(message: Rpc) {
  const { id, method, params } = message;
  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      return ok(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[1],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: "ethrayi", title: "Ethrayi", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping": return ok(id, {});
    case "tools/list": return ok(id, { tools: TOOLS });
    case "resources/list":
      return ok(id, { resources: [{ uri: WIDGET_URI, name: "split-card", title: "Ethrayi split card", mimeType: "text/html;profile=mcp-app" }] });
    case "resources/templates/list": return ok(id, { resourceTemplates: [] });
    case "prompts/list": return ok(id, { prompts: [] });
    case "resources/read":
      if (params?.uri !== WIDGET_URI) return err(id, -32002, `Unknown resource: ${params?.uri}`);
      return ok(id, { contents: [{
        uri: WIDGET_URI, mimeType: "text/html;profile=mcp-app", text: WIDGET_HTML,
        _meta: { ui: { prefersBorder: false }, "openai/widgetDescription": "A receipt showing what each person owes, with each person's items and their share of taxes and charges." },
      }] });
    case "tools/call": {
      const name = params?.name;
      if (name !== "split_bill" && name !== "show_split") return err(id, -32602, `Unknown tool: ${name}`);
      try {
        const { session, split, view } = computeSplit(params?.arguments ?? {});
        return ok(id, {
          content: [{ type: "text", text: summaryText(session, split) + (view.warnings.length ? `\n\nNote: ${view.warnings.join(" ")}` : "") }],
          structuredContent: view,
        });
      } catch (e) {
        if (e instanceof BillInputError) {
          return ok(id, { isError: true, content: [{ type: "text", text: `Fix these and call ${name} again:\n${e.message}` }] });
        }
        throw e;
      }
    }
    default:
      return id === undefined ? null : err(id, -32601, `Method not found: ${method}`);
  }
}

export const mcp = new Hono<AppEnv>();

mcp.post("/", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json(err(null, -32700, "Parse error"), 400); }
  const messages = (Array.isArray(body) ? body : [body]) as Rpc[];
  const replies = messages.map((m) => {
    if (!m || m.jsonrpc !== "2.0") return err(null, -32600, "Invalid request");
    if (!m.method) return null; // a response or stray message from the client
    if (m.id === undefined) { handle(m); return null; } // notification
    try { return handle(m); } catch (e) { console.error(e); return err(m.id, -32603, "Internal error"); }
  }).filter((r) => r !== null);
  if (replies.length === 0) return c.body(null, 202);
  return c.json(Array.isArray(body) ? replies : replies[0]);
});

// Stateless server: no server-initiated stream, no sessions to end.
mcp.get("/", (c) => c.body(null, 405, { Allow: "POST" }));
mcp.delete("/", (c) => c.body(null, 405, { Allow: "POST" }));
