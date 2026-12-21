import { displayTitle, type BillSession } from "../../shared/model";
import type { IconName, Tone } from "./ui";

/** Each meal gets its own icon and colour in lists, so a history reads at a glance. */
export function mealTile(s: BillSession): { icon: IconName; tone: Tone } {
  switch (displayTitle(s)) {
    case "Breakfast": return { icon: "coffee", tone: "amber" };
    case "Lunch": return { icon: "bowl", tone: "green" };
    case "Evening Tea": return { icon: "cookie", tone: "pink" };
    case "Dinner": return { icon: "moonStars", tone: "violet" };
    default: return { icon: "forkKnife", tone: "brand" };
  }
}

export function greeting(hour = new Date().getHours()): string {
  if (hour >= 5 && hour < 12) return "Good morning,";
  if (hour >= 12 && hour < 17) return "Good afternoon,";
  if (hour >= 17 && hour < 23) return "Good evening,";
  return "Up late,";
}
