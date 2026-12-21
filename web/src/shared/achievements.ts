// Gamification, worked out from finished splits alone (no extra state, so it works the same for the
// owner's cloud history and anyone's on-phone history): XP and a level, a weekly streak, and badges.
// Pure and deterministic, so the finale can compare "before" and "after" to celebrate new badges.

import { computedGrandTotal, occurredAt, type BillSession } from "./model";

export type BadgeTone = "brand" | "amber" | "green" | "blue" | "violet" | "pink";
export interface Badge { id: string; title: string; detail: string; icon: string; tone: BadgeTone }
export interface EarnedBadge extends Badge { earned: boolean; progress: number /* 0–1 */ }

export interface Stats {
  bills: number;
  totalPaise: number;
  friends: number;
  biggestTable: number;
  biggestBillPaise: number;
  lateNight: number;
  breakfasts: number;
  weekendBoth: boolean;
  topVenueVisits: number;
  streakWeeks: number;
  bestStreakWeeks: number;
  /** The friend you've eaten with most, by name, and how often. */
  topBuddy: { name: string; count: number } | null;
}

const total = (s: BillSession) => s.receipt?.printedGrandTotal ?? (s.receipt ? computedGrandTotal(s.receipt) : 0);
const hourOf = (s: BillSession) => new Date(occurredAt(s)).getHours();

/** Monday-based week number, counted from a fixed Monday, so consecutive weeks differ by one. */
export function weekIndex(time: number): number {
  const d = new Date(time);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day).getTime();
  return Math.round((monday - Date.UTC(2024, 0, 1)) / (7 * 86_400_000));
}

export function statsOf(history: readonly BillSession[], youPersonId: string | null, now = Date.now()): Stats {
  const done = history.filter((s) => s.receipt);
  const friends = new Map<string, { name: string; count: number }>();
  const venues = new Map<string, number>();
  const weekendDays = new Map<number, Set<number>>(); // week → {5: Sat, 6: Sun}
  for (const s of done) {
    for (const p of s.participants) {
      if (p.personId && p.personId === youPersonId) continue;
      const key = p.personId ?? `name:${p.name.toLowerCase()}`;
      const entry = friends.get(key) ?? { name: p.name, count: 0 };
      entry.count += 1;
      friends.set(key, entry);
    }
    const venue = s.receipt?.restaurantName?.trim().toLowerCase();
    if (venue) venues.set(venue, (venues.get(venue) ?? 0) + 1);
    const day = (new Date(occurredAt(s)).getDay() + 6) % 7;
    if (day >= 5) {
      const week = weekIndex(occurredAt(s));
      weekendDays.set(week, (weekendDays.get(week) ?? new Set()).add(day));
    }
  }
  const weeks = new Set(done.map((s) => weekIndex(occurredAt(s))));
  const thisWeek = weekIndex(now);
  // A streak counts back from this week, or last week if nothing has happened yet this week.
  let streak = 0;
  for (let w = weeks.has(thisWeek) ? thisWeek : thisWeek - 1; weeks.has(w); w--) streak++;
  let best = 0, run = 0, previous: number | null = null;
  for (const w of [...weeks].sort((a, b) => a - b)) { run = previous !== null && w === previous + 1 ? run + 1 : 1; best = Math.max(best, run); previous = w; }
  const buddy = [...friends.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];

  return {
    bills: done.length,
    totalPaise: done.reduce((t, s) => t + total(s), 0),
    friends: friends.size,
    biggestTable: Math.max(0, ...done.map((s) => s.participants.length)),
    biggestBillPaise: Math.max(0, ...done.map(total)),
    lateNight: done.filter((s) => { const h = hourOf(s); return h >= 23 || h < 4; }).length,
    breakfasts: done.filter((s) => { const h = hourOf(s); return h >= 5 && h < 11; }).length,
    weekendBoth: [...weekendDays.values()].some((days) => days.size === 2),
    topVenueVisits: Math.max(0, ...venues.values()),
    streakWeeks: streak,
    bestStreakWeeks: Math.max(best, streak),
    topBuddy: buddy ? { name: buddy.name, count: buddy.count } : null,
  };
}

// --- Levels ---------------------------------------------------------------------------------------

export const LEVELS = [
  { at: 0, title: "Newcomer" },
  { at: 100, title: "Snacker" },
  { at: 300, title: "Regular" },
  { at: 650, title: "Foodie" },
  { at: 1100, title: "Feaster" },
  { at: 1800, title: "Gourmet" },
  { at: 2800, title: "Connoisseur" },
  { at: 4200, title: "Legend" },
] as const;

/** 60 XP a split, 15 more for each person beyond the first, and 25 for every badge. */
export function xpOf(history: readonly BillSession[], badgesEarned: number): number {
  return history.filter((s) => s.receipt).reduce((t, s) => t + 60 + 15 * Math.max(0, s.participants.length - 1), 0) + 25 * badgesEarned;
}

export interface Level { number: number; title: string; xp: number; floor: number; next: number | null; progress: number }

export function levelOf(xp: number): Level {
  let index = 0;
  for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i]!.at) index = i;
  const floor = LEVELS[index]!.at;
  const next = LEVELS[index + 1]?.at ?? null;
  return { number: index + 1, title: LEVELS[index]!.title, xp, floor, next, progress: next === null ? 1 : (xp - floor) / (next - floor) };
}

// --- Badges ---------------------------------------------------------------------------------------

const BADGES: (Badge & { goal: (s: Stats) => number })[] = [
  { id: "first-bite", title: "First bite", detail: "Finish your first split", icon: "forkKnife", tone: "brand", goal: (s) => s.bills / 1 },
  { id: "regular", title: "Regular", detail: "Finish 5 splits", icon: "receipt", tone: "amber", goal: (s) => s.bills / 5 },
  { id: "paisa-perfect", title: "Paisa perfect", detail: "Finish 10 splits, every one to the paisa", icon: "seal", tone: "green", goal: (s) => s.bills / 10 },
  { id: "feast-mode", title: "Feast mode", detail: "Finish 25 splits", icon: "crown", tone: "violet", goal: (s) => s.bills / 25 },
  { id: "squad", title: "Squad goals", detail: "Split one bill six ways or more", icon: "group", tone: "blue", goal: (s) => s.biggestTable / 6 },
  { id: "social", title: "Social butterfly", detail: "Eat out with 10 different friends", icon: "people", tone: "pink", goal: (s) => s.friends / 10 },
  { id: "big-night", title: "Big night out", detail: "Split a bill over ₹5,000", icon: "fire", tone: "brand", goal: (s) => s.biggestBillPaise / 500_000 },
  { id: "night-owl", title: "Night owl", detail: "Split a bill after 11 pm", icon: "moon", tone: "violet", goal: (s) => s.lateNight / 1 },
  { id: "early-bird", title: "Breakfast club", detail: "Split a breakfast bill", icon: "sun", tone: "amber", goal: (s) => s.breakfasts / 1 },
  { id: "weekender", title: "Weekend warrior", detail: "Eat out on a Saturday and the Sunday after", icon: "calendar", tone: "green", goal: (s) => (s.weekendBoth ? 1 : 0) },
  { id: "loyal", title: "Loyal regular", detail: "Go back to the same place 3 times", icon: "heart", tone: "pink", goal: (s) => s.topVenueVisits / 3 },
  { id: "on-a-roll", title: "On a roll", detail: "Eat out 3 weeks in a row", icon: "lightning", tone: "blue", goal: (s) => s.bestStreakWeeks / 3 },
];

export function badgesOf(stats: Stats): EarnedBadge[] {
  return BADGES.map(({ goal, ...badge }) => {
    const progress = Math.max(0, Math.min(1, goal(stats)));
    return { ...badge, earned: progress >= 1, progress };
  });
}

export interface Progress { stats: Stats; badges: EarnedBadge[]; level: Level }

export function progressOf(history: readonly BillSession[], youPersonId: string | null, now = Date.now()): Progress {
  const stats = statsOf(history, youPersonId, now);
  const badges = badgesOf(stats);
  return { stats, badges, level: levelOf(xpOf(history, badges.filter((b) => b.earned).length)) };
}

/** Badges a new split unlocks: earned after, not before. */
export function newlyEarned(before: Progress, after: Progress): EarnedBadge[] {
  const had = new Set(before.badges.filter((b) => b.earned).map((b) => b.id));
  return after.badges.filter((b) => b.earned && !had.has(b.id));
}

