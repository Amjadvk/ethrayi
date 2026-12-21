import { describe, expect, it } from "vitest";
import { computeSplit, mcp } from "../src/worker/mcp";

const spiceGarden = {
  restaurant: "SPICE GARDEN RESTAURANT",
  billedAt: "2026-10-02T13:05",
  people: ["Rahul", "Sarah", "Amjad"],
  items: [
    { name: "Chicken Dum Biryani", quantity: 1, amount: "260.00", sharedBy: [{ person: "Rahul" }] },
    { name: "Fresh Lime", quantity: 1, amount: "80.00", sharedBy: [{ person: "rahul" }] },
    { name: "Vegetable Fried Rice", quantity: 1, amount: "210.00", sharedBy: [{ person: "Sarah" }] },
    { name: "Butter Chicken Curry", quantity: 1, amount: "340.00", sharedBy: [{ person: "Amjad" }] },
    { name: "Garlic Naan", quantity: 3, amount: "180.00", sharedBy: [{ person: "Amjad" }] },
    { name: "Coca Cola", quantity: 2, amount: "100.00", sharedBy: [{ person: "Amjad" }] },
  ],
  charges: [
    { label: "CGST 2.5%", kind: "cgst", amount: "29.25" },
    { label: "SGST 2.5%", kind: "sgst", amount: "29.25" },
    { label: "Service Charge", kind: "serviceCharge", amount: "58.50" },
    { label: "Discount", kind: "discount", amount: "-50.00" },
  ],
  printedTotal: "1,237.00",
};

const rpc = (body: unknown) => mcp.request("/", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });

describe("computeSplit (ChatGPT's reading → exact split)", () => {
  it("reproduces the spec example to the paisa", () => {
    const { view } = computeSplit(spiceGarden);
    expect(view.balanced).toBe(true);
    expect(view.overview.grandTotal).toBe(123700);
    expect(view.people.reduce((t, p) => t + p.total, 0)).toBe(123700);
    expect(view.people.find((p) => p.name === "Rahul")!.food).toBe(34000);
    expect(view.people.find((p) => p.name === "Amjad")!.food).toBe(62000);
    expect(view.venue).toBe("SPICE GARDEN RESTAURANT");
    expect(view.meal).toBe("Lunch");
    expect(view.unassigned).toBeNull();
  });

  it("keeps unclaimed dishes visible and still balances", () => {
    const { view } = computeSplit({ ...spiceGarden, items: spiceGarden.items.map((i, n) => (n === 4 ? { ...i, sharedBy: [] } : i)) });
    expect(view.unassigned?.items[0]?.title).toBe("Garlic Naan");
    expect(view.balanced).toBe(true);
    expect(view.warnings.some((w) => w.includes("nobody claimed"))).toBe(true);
  });

  it("reports every problem at once instead of guessing", () => {
    expect(() => computeSplit({ ...spiceGarden, items: [{ name: "Tea", quantity: 1, amount: "twenty", sharedBy: [{ person: "Ghost" }] }] }))
      .toThrow(/"twenty" isn't an amount[\s\S]*"Ghost" isn't in people/);
  });
});

describe("MCP over streamable HTTP", () => {
  it("initializes with instructions and lists both tools", async () => {
    const init = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })).json() as any;
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.instructions).toContain("Never do the split arithmetic yourself");

    expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);

    const list = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json() as any;
    expect(list.result.tools.map((t: any) => t.name)).toEqual(["split_bill", "show_split"]);
    expect(list.result.tools[1]._meta.ui.resourceUri).toBe("ui://ethrayi/split-v2.html");
    expect(list.result.tools[0]._meta).toBeUndefined(); // data tool carries no UI
  });

  it("calls split_bill and serves the card", async () => {
    const call = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "split_bill", arguments: spiceGarden } })).json() as any;
    expect(call.result.isError).toBeUndefined();
    expect(call.result.structuredContent.overview.grandTotal).toBe(123700);
    expect(call.result.content[0].text).toContain("Grand total: ₹1,237");

    const read = await (await rpc({ jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "ui://ethrayi/split-v2.html" } })).json() as any;
    expect(read.result.contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect(read.result.contents[0].text).toContain("ui/notifications/tool-result");
  });

  it("returns fixable tool errors and protocol errors properly", async () => {
    const bad = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "split_bill", arguments: { people: [], items: [] } } })).json() as any;
    expect(bad.result.isError).toBe(true);
    const unknown = await (await rpc({ jsonrpc: "2.0", id: 6, method: "nope" })).json() as any;
    expect(unknown.error.code).toBe(-32601);
    expect((await mcp.request("/", { method: "GET" })).status).toBe(405);
  });
});
