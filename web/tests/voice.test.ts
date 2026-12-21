import { describe, expect, it } from "vitest";
import { buildVoicePlan, matchName, nameScore, parseVoiceOrders, soundKey } from "../src/shared/voice";

const known = [
  { id: "amjad", name: "Amjad" }, { id: "sanu", name: "Sanu" }, { id: "najim", name: "Najim" },
  { id: "divin", name: "Divin" }, { id: "ryan", name: "Ryan" }, { id: "anu", name: "Anu" },
];
const who = (heard: string) => matchName(heard, known)?.id ?? null;

describe("matching heard names to people", () => {
  it("hears the same name however it's spelled", () => {
    expect(who("Najeem")).toBe("najim");
    expect(who("Sanoo")).toBe("sanu");
    expect(who("Amjath")).toBe("amjad");
    expect(who("divin")).toBe("divin");
    expect(soundKey("Najeem")).toBe(soundKey("Najim"));
  });

  it("accepts a near miss on a longer name", () => {
    expect(who("Devin")).toBe("divin");
    expect(who("Nazim")).toBe("najim");
  });

  it("treats a name close to nobody as someone new", () => {
    expect(who("Fathima")).toBeNull();
    expect(who("Rahul")).toBeNull();
  });

  it("never guesses between short names", () => {
    expect(who("Ali")).toBeNull(); // not Anu
    expect(who("Annu")).toBe("anu"); // the same sound
  });

  it("matches a first name to a saved full name", () => {
    expect(matchName("Sanu", [{ id: "s", name: "Sanu K" }])?.id).toBe("s");
    expect(nameScore("Sanu", "Sanu K")).toBeGreaterThan(0.9);
  });

  it("asks rather than guessing between two similar people", () => {
    expect(matchName("Rishan", [{ id: "a", name: "Rishad" }, { id: "b", name: "Rishal" }])).toBeNull();
  });

  it("prefers the earlier candidate (the table) on an exact tie", () => {
    expect(matchName("Sanu", [{ id: "seated", name: "Sanu" }, { id: "saved", name: "Sanu" }])?.id).toBe("seated");
  });
});

describe("reading the voice reply", () => {
  it("keeps people, dish and a whole quantity", () => {
    const orders = parseVoiceOrders(`{"orders":[
      {"people":["Amjad"],"dish":"Parotta","quantity":1.3},
      {"people":["Sanu"],"dish":"Masala Dosa","quantity":2},
      {"people":["Najim","Divin","najim"],"dish":"Chicken Biryani","quantity":1},
      {"people":[],"dish":"Tea","quantity":1},
      {"people":["Ryan"],"dish":"  ","quantity":1},
      {"people":["Ryan"],"dish":"Lime Juice","quantity":0}
    ]}`);
    expect(orders).toEqual([
      { people: ["Amjad"], dish: "Parotta", quantity: 1 },
      { people: ["Sanu"], dish: "Masala Dosa", quantity: 2 },
      { people: ["Najim", "Divin"], dish: "Chicken Biryani", quantity: 1 },
      { people: ["Ryan"], dish: "Lime Juice", quantity: 1 },
    ]);
  });

  it("survives prose around the JSON, and garbage", () => {
    expect(parseVoiceOrders('Here you go: {"orders":[{"people":["Sanu"],"dish":"Tea","quantity":1}]}')).toHaveLength(1);
    expect(parseVoiceOrders("no idea")).toEqual([]);
  });
});

describe("the preview plan", () => {
  it("groups by person, resolves names, and merges repeated dishes", () => {
    const seated = [{ id: "p-you", name: "Amjad" }, { id: "p-sanu", name: "Sanu" }];
    const saved = [{ id: "najim", name: "Najim" }, { id: "divin", name: "Divin" }];
    const plan = buildVoicePlan([
      { people: ["I"], dish: "Parotta", quantity: 1 },
      { people: ["Sanoo"], dish: "Tea", quantity: 1 },
      { people: ["Sanu"], dish: "Masala Dosa", quantity: 2 },
      { people: ["Najeem", "Devin"], dish: "Chicken Biryani", quantity: 1 },
      { people: ["fathima"], dish: "Lime Juice", quantity: 1 },
      { people: ["Amjad"], dish: "parotta", quantity: 2 },
    ], seated, saved, { seatedId: "p-you" });
    expect(plan.map((e) => [e.key, e.sure])).toEqual([
      ["seated:p-you", true], ["seated:p-sanu", true], ["saved:najim", true], ["saved:divin", false], ["new:fathima", true],
    ]);
    expect(plan[0]!.dishes).toEqual([{ dish: "Parotta", quantity: 3, shared: false }]);
    expect(plan[1]!.dishes.map((d) => d.dish)).toEqual(["Tea", "Masala Dosa"]);
    expect(plan[2]!.dishes).toEqual([{ dish: "Chicken Biryani", quantity: 1, shared: true }]);
    expect(plan[4]!.target).toEqual({ kind: "new", name: "Fathima" });
  });
});
