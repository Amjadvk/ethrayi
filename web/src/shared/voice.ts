// Taking orders by voice. Someone at the table says "Sanu had a tea and two masala dosas, Najim had
// a biryani…"; the worker turns the recording into text (Whisper) and the text into who had what
// (the user's reader). This file is the part that must be exact and testable: reading that reply,
// and deciding which spoken name is which person.
//
// Names are matched here, not trusted to the AI alone. Speech-to-text spells Indian names many ways
// (Najim / Najeem / Nazim, Sanu / Sanoo, Divin / Devin), so a heard name is compared with everyone
// at the table and everyone saved, by spelling and by sound. A close, clear match is that person; a
// name close to nobody is someone new. Every decision stays editable in the preview.

export interface VoiceOrder { people: string[]; dish: string; quantity: number }
export interface VoiceReply { transcript: string; orders: VoiceOrder[] }

export function parseVoiceOrders(text: string): VoiceOrder[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let raw: unknown;
  try { raw = JSON.parse(text.slice(start, end + 1)).orders; } catch { return []; }
  return (Array.isArray(raw) ? raw : []).flatMap((o: any): VoiceOrder[] => {
    const dish = typeof o?.dish === "string" ? o.dish.trim().replace(/\s+/g, " ").slice(0, 120) : "";
    const people = (Array.isArray(o?.people) ? o.people : typeof o?.person === "string" ? [o.person] : [])
      .map((p: unknown) => (typeof p === "string" ? p.trim().replace(/\s+/g, " ").slice(0, 60) : ""))
      .filter((p: string, i: number, all: string[]) => p && all.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i);
    if (!dish || people.length === 0) return [];
    const n = Number(o?.quantity);
    const quantity = Number.isFinite(n) && n > 0 ? Math.min(99, Math.max(1, Math.round(n))) : 1;
    return [{ people, dish, quantity }];
  });
}

// --- Matching a heard name to a person -------------------------------------------------------------

/** Lowercase letters and spaces only, accents removed. */
export function normalName(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** A rough "how it sounds" key for Indian names written in English letters. */
export function soundKey(name: string): string {
  return normalName(name).replace(/ /g, "")
    .replace(/ph/g, "f").replace(/([bcdgjkpst])h/g, "$1")
    .replace(/[cq]/g, "k").replace(/x/g, "ks").replace(/w/g, "v").replace(/z/g, "s")
    .replace(/ee|ea|ie|ey|y/g, "i").replace(/oo|ou/g, "u")
    .replace(/(.)\1+/g, "$1");
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length]!;
}

const similarity = (a: string, b: string) => (a || b ? 1 - distance(a, b) / Math.max(a.length, b.length) : 0);

/** 0–1: how likely a heard name is this person's name. 1 means the same name, however spelled. */
export function nameScore(heard: string, known: string): number {
  const h = normalName(heard), k = normalName(known);
  if (!h || !k) return 0;
  if (h === k || soundKey(h) === soundKey(k)) return 1;
  const hFirst = h.split(" ")[0]!, kFirst = k.split(" ")[0]!;
  // "Sanu" said, "Sanu K" saved: the same person when the first names agree.
  if (hFirst === kFirst || soundKey(hFirst) === soundKey(kFirst)) return 0.95;
  return Math.max(similarity(h, k), similarity(soundKey(h), soundKey(k)), similarity(soundKey(hFirst), soundKey(kFirst)) * 0.97);
}

export interface NameCandidate { id: string; name: string }
export interface NameMatch { id: string; score: number }

/** Below this a heard name is someone new. Short names must match outright. */
export const MATCH_THRESHOLD = 0.75;

/** The person a heard name belongs to, or null when it's nobody known (a new person). Candidates
 *  come in priority order (people at the table first), which also breaks exact ties. */
export function matchName(heard: string, candidates: readonly NameCandidate[]): NameMatch | null {
  const ranked = rankNames(heard, candidates);
  const best = ranked[0];
  if (!best) return null;
  if (best.score === 1) return best;
  if (soundKey(heard).length <= 3) return null; // "Anu" vs "Annu" is fine (score 1); "Ali" vs "Ani" is not
  if (best.score < MATCH_THRESHOLD) return null;
  const runnerUp = ranked[1];
  if (runnerUp && best.score - runnerUp.score < 0.05) return null; // two people sound alike: ask, don't guess
  return best;
}

/** Everyone, most likely first. Stable for equal scores, so results never depend on luck. */
export function rankNames(heard: string, candidates: readonly NameCandidate[]): NameMatch[] {
  return candidates
    .map((c, index) => ({ id: c.id, score: nameScore(heard, c.name), index }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ id, score }) => ({ id, score }));
}

// --- The preview plan: one entry per person, their dishes merged ------------------------------------

export type VoiceTarget = { kind: "seated"; id: string } | { kind: "saved"; id: string } | { kind: "new"; name: string };
export interface VoiceDish { dish: string; quantity: number; shared: boolean }
export interface VoiceEntry {
  /** Stable identity of who this is: "seated:<participant id>", "saved:<person id>" or "new:<name>". */
  key: string;
  heard: string;
  target: VoiceTarget;
  /** 1 when the name was certain (same name, or nobody similar). Lower means "check this". */
  sure: boolean;
  dishes: VoiceDish[];
}

const SELF = new Set(["you", "me", "i", "myself", "mine", "my self"]);

export const targetKey = (t: VoiceTarget) => (t.kind === "new" ? `new:${normalName(t.name)}` : `${t.kind}:${t.id}`);

/** Groups what was said by person. `seated` are the people already at the table (matched first),
 *  `saved` everyone else the user has saved; `me` is the user's own person, for "I" and "You". */
export function buildVoicePlan(
  orders: readonly VoiceOrder[], seated: readonly NameCandidate[], saved: readonly NameCandidate[],
  me: { seatedId?: string; savedId?: string } = {},
): VoiceEntry[] {
  const candidates = [...seated.map((c) => ({ id: `seated:${c.id}`, name: c.name })), ...saved.map((c) => ({ id: `saved:${c.id}`, name: c.name }))];
  const entries = new Map<string, VoiceEntry>();
  const resolve = (heard: string): { target: VoiceTarget; sure: boolean } => {
    if (SELF.has(normalName(heard))) {
      if (me.seatedId) return { target: { kind: "seated", id: me.seatedId }, sure: true };
      if (me.savedId) return { target: { kind: "saved", id: me.savedId }, sure: true };
    }
    const match = matchName(heard, candidates);
    if (match) {
      const [kind, ...rest] = match.id.split(":");
      return { target: { kind: kind as "seated" | "saved", id: rest.join(":") }, sure: match.score === 1 || match.score >= 0.95 };
    }
    // Someone new. Unsure if a known person was close but not clear.
    const nearest = rankNames(heard, candidates)[0];
    return { target: { kind: "new", name: titleCase(heard) }, sure: !nearest || nearest.score < 0.6 };
  };
  for (const order of orders) {
    for (const heard of order.people) {
      const { target, sure } = resolve(heard);
      const key = targetKey(target);
      const entry = entries.get(key) ?? { key, heard, target, sure, dishes: [] };
      entry.sure &&= sure;
      addDish(entry.dishes, { dish: order.dish, quantity: order.quantity, shared: order.people.length > 1 });
      entries.set(key, entry);
    }
  }
  return [...entries.values()];
}

/** Adds a dish to a list, adding up the quantity when it's already there. */
export function addDish(list: VoiceDish[], dish: VoiceDish): void {
  const same = list.find((d) => normalName(d.dish) === normalName(dish.dish));
  if (same) { same.quantity = Math.min(99, same.quantity + dish.quantity); same.shared ||= dish.shared; }
  else list.push({ ...dish });
}

export function titleCase(name: string): string {
  return name.trim().replace(/\s+/g, " ").split(" ").map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w)).join(" ");
}
