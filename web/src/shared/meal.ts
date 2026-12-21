// Port of ReceiptDate.mealName and the Home/New Split default titles.

export function mealName(hour: number): string {
  if (hour >= 4 && hour < 11) return "Breakfast";
  if (hour >= 11 && hour < 16) return "Lunch";
  if (hour >= 16 && hour < 18) return "Evening Tea";
  return "Dinner"; // 18:00 through to 04:00
}

/** The placeholder title when a split starts, before any bill has been read. */
export function defaultTitle(hour = new Date().getHours()): string {
  if (hour >= 5 && hour < 11) return "Breakfast";
  if (hour >= 11 && hour < 16) return "Lunch";
  if (hour >= 16 && hour < 21) return "Dinner";
  return "Late Night";
}

/** The hour as printed, read straight from `YYYY-MM-DDTHH:MM`, so no time zone can move it. */
export function printedHour(iso: string | null | undefined): number | null {
  const match = iso?.match(/T(\d{2}):\d{2}/);
  if (!match) return null;
  const hour = Number(match[1]);
  return hour >= 0 && hour < 24 ? hour : null;
}
