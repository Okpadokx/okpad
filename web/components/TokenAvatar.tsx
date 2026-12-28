export function TokenAvatar({ symbol, address, size = 40 }: { symbol: string; address?: string; size?: number }) {
  const seed = `${address || "okpad"}:${symbol || "TKN"}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 33 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const mark = (symbol || "?").slice(0, 3).toUpperCase();
  return (
    <div
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line font-display text-[11px] font-semibold tracking-wide text-ink"
      style={{
        width: size,
        height: size,
        background: `hsl(${hue} 18% 12%)`,
      }}
      aria-hidden="true"
    >
      <span className="relative tabular">{mark}</span>
    </div>
  );
}
