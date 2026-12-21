// Port of Ethrayi/Core/Money.swift.
//
// Every currency value is an integer count of paise. Nothing here divides a money value into a
// float: formatting splits the integer into rupees and paise and prints each part separately.

/** Extracts the first decimal number from free text (`"₹1,234.50"`, `"Rs. 60.00"`) as paise.
 *  Rounds half away from zero at the paisa, like `NSDecimalRound(.plain)`. */
export function parsePaise(raw: string): number | null {
  let digits = "";
  let seenDot = false;
  let started = false;
  let negative = false;
  for (const ch of raw) {
    if (ch === "-" && !started) { negative = true; continue; }
    if (ch >= "0" && ch <= "9") { digits += ch; started = true; }
    else if (ch === "." && started && !seenDot) { digits += ch; seenDot = true; }
    else if (ch === "," && started) continue; // thousands separator
    else if (started) break;
  }
  if (!started) return null;

  const [whole = "0", fraction = ""] = digits.split(".");
  const padded = (fraction + "000").slice(0, 3);
  let paise = Number(whole) * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) paise += 1;
  if (!Number.isSafeInteger(paise)) return null;
  return negative ? -paise : paise;
}

const rupeeGrouping = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** `₹1,234.50`, or `₹1,234` when the amount is a whole rupee value. Indian digit grouping
 *  (1,23,456) regardless of the browser's locale, because these are Indian bills. */
export function formatPaise(paise: number, opts: { showsSign?: boolean } = {}): string {
  const magnitude = Math.abs(paise);
  const rupees = Math.trunc(magnitude / 100); // integer division of an integer: exact
  const rest = magnitude % 100;
  let body = rupeeGrouping.format(rupees);
  if (rest !== 0) body += "." + String(rest).padStart(2, "0");
  if (paise < 0) return "-₹" + body;
  return (opts.showsSign ? "+₹" : "₹") + body;
}

export function sumPaise(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Plain digits to seed an editable field: "260" or "262.50". */
export function editablePaise(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const magnitude = Math.abs(paise);
  const rest = magnitude % 100;
  return sign + String(Math.trunc(magnitude / 100)) + (rest ? "." + String(rest).padStart(2, "0") : "");
}
