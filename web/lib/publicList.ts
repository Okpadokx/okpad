import { isImpersonationToken, isOfficialToken } from "./impersonation.ts";
import type { LaunchSnapshot, SnapshotToken } from "./snapshotCodec.ts";

/**
 * Which tokens go into the public list when there are too many to send. Launching costs very little, so
 * somebody can add thousands of tokens in a day. The list therefore keeps the tokens with real money in
 * them, which spam cannot fake cheaply, next to the newest ones. Everything else stays reachable through
 * /api/search and on its own page.
 */
export const MAX_LISTED = 500;
/** The home page has its first rows in the HTML and loads the longer list right after. */
export const MAX_FIRST_ROWS = 100;
const MAX_TEXT = 700;

function poolValueUsd(token: SnapshotToken): number {
  if (!Number.isInteger(token.quoteDecimals) || token.quoteDecimals < 0 || token.quoteDecimals > 255) return 0;
  const amount = Number(token.poolQuoteBalance ?? 0) / 10 ** token.quoteDecimals;
  const value = amount * Number(token.quoteUsd);
  return Number.isFinite(value) ? value : 0;
}

function traded(token: SnapshotToken): boolean {
  return token.txns24h.buys + token.txns24h.sells > 0 || Number(token.marketCap) > Number(token.startingMc) * 1.02;
}

/** At most `max` tokens in launch order, oldest first like the full list. Returns the same array when all fit. */
export function pickListed(tokens: readonly SnapshotToken[], max = MAX_LISTED): readonly SnapshotToken[] {
  if (tokens.length <= max) return tokens;
  const picked = new Set<string>();
  // Fakes of OKPad are hidden on the site, so they must not use up places. Rows without a price show nothing useful.
  const usable = tokens.filter((t) => isOfficialToken(t.address) || (!isImpersonationToken(t) && !t.unread));
  const take = (list: readonly SnapshotToken[], share: number) => {
    let left = Math.floor(max * share);
    for (const token of list) {
      if (left <= 0 || picked.size >= max) break;
      if (picked.has(token.address)) continue;
      picked.add(token.address);
      left -= 1;
    }
  };
  const by = (value: (t: SnapshotToken) => number) => {
    const values = new Map(usable.map((t) => [t.address, value(t)]));
    return [...usable].sort((a, b) => values.get(b.address)! - values.get(a.address)!);
  };
  take(usable.filter((t) => isOfficialToken(t.address)), 1);
  const active = usable.filter(traded);
  const activeSet = new Set(active.map((t) => t.address));
  take(by((t) => (activeSet.has(t.address) ? Number(t.volume24hUsd) || 0 : -1)).filter((t) => activeSet.has(t.address)), 0.25);
  take(by((t) => (activeSet.has(t.address) ? Number(t.marketCapUsd) || 0 : -1)).filter((t) => activeSet.has(t.address)), 0.25);
  take(by(poolValueUsd), 0.2);
  take([...usable].reverse(), 1);
  return tokens.filter((t) => picked.has(t.address));
}

/** Smaller row for long lists: the links and picture stay, and a long description is cut. */
export function compactRow(token: SnapshotToken): SnapshotToken {
  if (token.metadataURI.length <= MAX_TEXT) return token;
  return { ...token, metadataURI: compactMetadata(token.metadataURI) };
}

function compactMetadata(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== "string" || !value || key.length > 20) continue;
      if (key === "description") out[key] = Array.from(value).slice(0, 140).join("");
      else if (value.length <= 300) out[key] = value;
    }
    return JSON.stringify(out);
  } catch {
    return raw.length <= 300 ? raw : "";
  }
}

/** For totals made from a list that came back without one set of OKPad contracts. */
export const INCOMPLETE_LIST_TEXT = "Some of OKPad's contracts couldn't be read just now, so tokens and totals here can be missing or out of date.";

export function publicList(snapshot: LaunchSnapshot, max: number): LaunchSnapshot {
  const listed = pickListed(snapshot.tokens, max);
  if (listed.length === snapshot.tokens.length) return snapshot;
  return { ...snapshot, tokens: listed.map(compactRow), tokenCount: snapshot.tokens.length };
}

export type SearchRow = Pick<SnapshotToken, "address" | "name" | "symbol" | "metadataURI" | "createdAt" | "marketCapUsd">;

export const MIN_QUERY = 2;
const MAX_RESULTS = 20;
/** Whole rows are larger, and nobody scrolls through more matches than this. */
export const MAX_ROW_RESULTS = 40;
const MAX_QUERY = 64;

/** Lower case without styling, so "ＭＯＯＮ" finds "moon". */
export function searchText(raw: string): string {
  return raw.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

/** 0 for an exact name, ticker or address, 1 for one that starts with the query, 2 for one that holds it, -1 for no match. */
export function searchRank(token: Pick<SnapshotToken, "address" | "name" | "symbol">, q: string): number {
  const name = searchText(token.name);
  const symbol = searchText(token.symbol);
  const address = token.address.toLowerCase();
  if (address === q || symbol === q || name === q) return 0;
  if (symbol.startsWith(q) || name.startsWith(q)) return 1;
  return name.includes(q) || symbol.includes(q) || (q.length >= 6 && address.includes(q)) ? 2 : -1;
}

/** Whole rows for a list on the page, best match first, plus how many tokens match in all. */
export function searchTokenRows(tokens: readonly SnapshotToken[], rawQuery: string, max: number): { rows: SnapshotToken[]; total: number } {
  const q = searchText(rawQuery.slice(0, MAX_QUERY));
  if (q.length < MIN_QUERY) return { rows: [], total: 0 };
  const hits: { token: SnapshotToken; rank: number }[] = [];
  for (const token of tokens) {
    const rank = searchRank(token, q);
    if (rank >= 0 && !isImpersonationToken(token)) hits.push({ token, rank });
  }
  const rows = hits
    .sort((a, b) => a.rank - b.rank || Number(b.token.marketCapUsd) - Number(a.token.marketCapUsd) || Number(a.token.createdAt) - Number(b.token.createdAt))
    .slice(0, max)
    .map(({ token }) => compactRow(token));
  return { rows, total: hits.length };
}

/** Best matches in the full list: exact ticker or name first, then by market cap. */
export function searchTokens(tokens: readonly SnapshotToken[], rawQuery: string): SearchRow[] {
  return searchTokenRows(tokens, rawQuery, MAX_RESULTS).rows.map(({ address, name, symbol, metadataURI, createdAt, marketCapUsd }) => ({ address, name, symbol, metadataURI, createdAt, marketCapUsd }));
}
