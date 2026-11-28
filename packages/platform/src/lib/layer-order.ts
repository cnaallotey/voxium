/**
 * The layer order as the editor's form holds it: one number field a layer, `l<i>.pos`, where i is the layer's place in
 * the draft and the number its place from the top, 1 first. The visual board and the plain fields both write these, so
 * the form the server reads is the same with or without scripts.
 */

/** A list with one item moved to another place. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/** The number each layer's field gets for an order, by the layer's place in the draft. */
export function positionsFor(layers: readonly string[], order: readonly string[]): number[] {
  return layers.map((l) => order.indexOf(l) + 1);
}

/** The order the fields say, or null while they do not hold each place from 1 once, as when someone is typing. */
export function orderFromPositions(layers: readonly string[], positions: readonly number[]): string[] | null {
  if (positions.length !== layers.length) return null;
  const out = new Array<string>(layers.length);
  for (const [i, p] of positions.entries()) {
    if (!Number.isInteger(p) || p < 1 || p > layers.length || out[p - 1] !== undefined) return null;
    out[p - 1] = layers[i];
  }
  return out;
}
