/** Turns real 24 hour price history into the small line on token cards. */
type Candle = { timestamp: number; open: number; close: number };

const DAY_SECONDS = 86_400;
const SLOTS = 32;
const MIN_CANDLES = 4;

/**
 * Evenly spaced prices for the last 24 hours, starting at the first trade in that window. A slot
 * without trades keeps the previous price, because the pool price did not move. Null when there are
 * too few candles to draw a line that means anything.
 */
export function sparkFromCandles(candles: readonly Candle[], nowSec: number): number[] | null {
  const rows = candles
    .filter((c) => c.timestamp > nowSec - DAY_SECONDS && c.timestamp <= nowSec && c.close > 0 && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp - b.timestamp);
  if (rows.length < MIN_CANDLES) return null;
  const start = rows[0]!.timestamp;
  const step = (nowSec - start) / (SLOTS - 1);
  if (step <= 0) return null;
  const out = [rows[0]!.open > 0 ? rows[0]!.open : rows[0]!.close];
  let index = 0;
  for (let slot = 1; slot < SLOTS; slot += 1) {
    const until = start + step * slot;
    while (index + 1 < rows.length && rows[index + 1]!.timestamp <= until) index += 1;
    out.push(rows[index]!.close);
  }
  return out.map((v) => Number(v.toPrecision(6)));
}

/** SVG path for a set of prices, padded so the stroke is not cut off at the edges. */
export function sparkPath(values: readonly number[], width: number, height: number, pad = 2): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  return values
    .map((value, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = range > 0 ? pad + (1 - (value - min) / range) * (height - pad * 2) : height / 2;
      return (i === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1);
    })
    .join("");
}
