export type LaunchMention = {
  name: string;
  symbol: string;
  imageUrl?: string;
};

const MENTION_RE = /(?:^|\s)@okpadfamily\s+launch\s+(.+)$/i;

/** Parse "@okpadfamily launch <name> <TICKER>". The last word is the ticker. */
export function parseLaunchMention(text: string, imageUrl?: string): LaunchMention | null {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const match = MENTION_RE.exec(cleaned);
  if (!match?.[1]) return null;
  const parts = match[1].trim().split(" ");
  if (parts.length < 2) return null;
  const symbol = parts[parts.length - 1] ?? "";
  const name = parts.slice(0, -1).join(" ");
  if (!name || !symbol) return null;
  return { name, symbol, imageUrl };
}
