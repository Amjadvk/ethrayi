import { describe, expect, it } from "vitest";
import { levelOf, newlyEarned, progressOf, statsOf, weekIndex } from "../src/shared/achievements";
import { newSession, type BillSession, type Participant } from "../src/shared/model";

const person = (id: string, name: string, personId: string | null = id): Participant => ({ id: `p-${id}`, personId, name, colorIndex: 0 });
function bill(at: Date, people: Participant[], totalPaise: number, venue: string | null = null): BillSession {
  const s = newSession("Lunch", people);
  s.createdAt = at.getTime();
  s.receipt = { restaurantName: venue, items: [], charges: [], printedGrandTotal: totalPaise, rawText: "", scannedAt: at.getTime(), billedAt: null, printedSubtotal: null, suspectPrintedTotal: null };
  return s;
}
const you = person("me", "Amjad");

describe("weeks and streaks", () => {
  it("numbers consecutive Monday-based weeks one apart", () => {
    expect(weekIndex(new Date(2026, 9, 26).getTime()) - weekIndex(new Date(2026, 9, 19).getTime())).toBe(1);
    expect(weekIndex(new Date(2026, 9, 26).getTime())).toBe(weekIndex(new Date(2026, 10, 1, 23).getTime())); // Mon..Sun
  });

  it("counts the current streak back from this week (or last)", () => {
    const now = new Date(2026, 9, 28).getTime(); // a Wednesday
    const history = [new Date(2026, 9, 20), new Date(2026, 9, 13), new Date(2026, 9, 6), new Date(2026, 8, 1)]
      .map((d) => bill(d, [you, person("s", "Sanu")], 10000));
    const stats = statsOf(history, "me", now);
    expect(stats.streakWeeks).toBe(3); // last week, and the two before (nothing yet this week)
    expect(stats.bestStreakWeeks).toBe(3);
  });
});

describe("badges and levels", () => {
  it("earns badges from what happened, never counting 'you' as a friend", () => {
    const table = [you, person("s", "Sanu"), person("n", "Najim"), person("d", "Divin"), person("r", "Ryan"), person("f", "Fathima")];
    const history = [
      bill(new Date(2026, 9, 24, 23, 30), table, 620000, "Ithappiris"), // Saturday, late, big, six people
      bill(new Date(2026, 9, 25, 8, 15), [you, person("s", "Sanu")], 24000, "Ithappiris"), // Sunday breakfast
    ];
    const { stats, badges, level } = progressOf(history, "me", new Date(2026, 9, 26).getTime());
    expect(stats.friends).toBe(5);
    expect(stats.topBuddy).toEqual({ name: "Sanu", count: 2 });
    const earned = badges.filter((b) => b.earned).map((b) => b.id).sort();
    expect(earned).toEqual(["big-night", "early-bird", "first-bite", "night-owl", "squad", "weekender"].sort());
    expect(badges.find((b) => b.id === "regular")!.progress).toBeCloseTo(0.4);
    expect(level.xp).toBe(60 + 75 + 60 + 15 + 25 * 6);
  });

  it("levels up at the thresholds", () => {
    expect(levelOf(0)).toMatchObject({ number: 1, title: "Newcomer", progress: 0 });
    expect(levelOf(150)).toMatchObject({ number: 2, title: "Snacker", progress: 0.25 });
    expect(levelOf(99999)).toMatchObject({ title: "Legend", next: null, progress: 1 });
  });

  it("tells the finale which badges a new split unlocked", () => {
    const first = bill(new Date(2026, 9, 20, 13), [you, person("s", "Sanu")], 10000);
    const before = progressOf([], "me");
    const after = progressOf([first], "me");
    expect(newlyEarned(before, after).map((b) => b.id)).toEqual(["first-bite"]);
    expect(newlyEarned(after, after)).toEqual([]);
  });
});
