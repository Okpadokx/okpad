/** Mirrored 5x5 block pattern and colour from an address, so a token without artwork stays recognisable. */
export type Identicon = { hue: number; cells: { x: number; y: number }[] };

function hash(seed: string): number {
  let value = 2166136261;
  for (let i = 0; i < seed.length; i += 1) value = Math.imul(value ^ seed.charCodeAt(i), 16777619) >>> 0;
  return value;
}

export function identicon(seed: string): Identicon {
  const key = seed.toLowerCase();
  const hue = hash(key + ":hue") % 360;
  let bits = hash(key + ":cells");
  const cells: Identicon["cells"] = [];
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      const on = (bits & 1) === 1;
      bits >>>= 1;
      if (!on) continue;
      cells.push({ x, y });
      if (x < 2) cells.push({ x: 4 - x, y });
    }
  }
  // An almost empty pattern looks like a missing image, so fall back to a solid centre block.
  return { hue, cells: cells.length >= 5 ? cells : [1, 2, 3].flatMap((y) => [1, 2, 3].map((x) => ({ x, y }))) };
}
