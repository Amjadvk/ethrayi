// Port of Ethrayi/Core/Allocator.swift.
//
// Splits a whole amount across weighted shares without ever losing or inventing a paisa, using
// the largest-remainder (Hamilton) method. `allocate(amount, weights)` always sums to `amount`,
// including negative amounts (discounts) and all-zero weights. Ties break on the lower index.

export function allocate(amount: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const sanitized = weights.map((w) => Math.max(0, w));
  const totalWeight = sanitized.reduce((a, b) => a + b, 0);
  const sign = amount < 0 ? -1 : 1;
  const magnitude = Math.abs(amount);

  // With no meaningful weights, fall back to an even split so the money still lands somewhere.
  if (totalWeight <= 0) {
    const base = weights.map(() => Math.floor(magnitude / weights.length));
    let leftover = magnitude - base.reduce((a, b) => a + b, 0);
    for (let i = 0; leftover > 0; i++, leftover--) base[i]! += 1;
    return base.map((b) => b * sign);
  }

  const base: number[] = [];
  const remainders: { index: number; remainder: number }[] = [];
  sanitized.forEach((weight, index) => {
    const numerator = magnitude * weight;
    base.push(Math.floor(numerator / totalWeight));
    remainders.push({ index, remainder: numerator % totalWeight });
  });

  let leftover = magnitude - base.reduce((a, b) => a + b, 0);
  const order = remainders.sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : b.remainder - a.remainder));
  for (let cursor = 0; leftover > 0; cursor++, leftover--) base[order[cursor % order.length]!.index]! += 1;
  return base.map((b) => b * sign);
}

/** Keyed variant: keeps each caller key attached to its share. */
export function allocateKeyed(amount: number, weights: readonly { key: string; weight: number }[]): Map<string, number> {
  const shares = allocate(amount, weights.map((w) => w.weight));
  const result = new Map<string, number>();
  weights.forEach((entry, index) => result.set(entry.key, (result.get(entry.key) ?? 0) + shares[index]!));
  return result;
}
