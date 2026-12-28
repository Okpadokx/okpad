export function TokenAvatar({ symbol, address, size = 40 }: { symbol: string; address?: string; size?: number }) {
  const seed = `${address || "okpad"}:${symbol || "TKN"}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 33 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 48) % 360;
  const mark = (symbol || "?").slice(0, 3).toUpperCase();
  return (
    <div
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line font-display text-[11px] font-semibold tracking-wide text-ink"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(145deg, hsl(${hue} 42% 18%), hsl(${hue2} 38% 10%))`,
      }}
      aria-hidden="true"
    >
      <span className="absolute inset-0 opacity-40" style={{ background: `radial-gradient(circle at 30% 20%, hsl(${hue} 80% 62% / 0.45), transparent 55%)` }} />
      <span className="relative tabular">{mark}</span>
    </div>
  );
}
