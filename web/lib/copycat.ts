/**
 * Copycat detection for token launches (plan item 21).
 *
 * Compares a new token's name, ticker and artwork URL against:
 *  - existing OKPad tokens (including hidden test tokens, whose names are listed below),
 *  - the quote assets OKPad pairs with (OKB, USDC, xBTC, the xStock tickers, ...),
 *  - well-known coins and the OKPad brand itself.
 *
 * Matching uses a normalized form so look-alikes are caught: case, spaces and
 * punctuation are ignored, full-width and styled Unicode letters are folded (NFKC),
 * common Cyrillic/Greek look-alike letters are mapped to Latin, leetspeak digits are
 * mapped to letters, zero-width characters are dropped, and a trailing "coin", "token",
 * "inu", "official" or similar suffix is ignored. Warning only: nothing is blocked.
 */

export type CopycatField = "name" | "ticker" | "image";

export type CopycatTargetKind = "okpad-token" | "quote-asset" | "well-known" | "okpad-brand";

export interface CopycatTarget {
  kind: CopycatTargetKind;
  name: string;
  symbol: string;
  image?: string;
  imageHash?: string;
  address?: string;
  /**
   * Launch time in unix seconds, as a decimal string. Used so that only a later token is
   * flagged as a copy of an earlier one.
   */
  createdAt?: string;
  /** Position in the launch list. Only orders tokens of the same factory (see compareLaunchOrder). */
  launchIndex?: number;
  /** Factory that launched the token (lib/suites.ts). */
  factory?: string;
}

export interface CopycatMatch {
  field: CopycatField;
  kind: CopycatTargetKind;
  /** Human label of the thing being copied, e.g. "USDC" or "V15 E2E DIV (V15DIV)". */
  target: string;
  targetAddress?: string;
  /** "same" for an identical normalized value, "similar" for a one-character change. */
  match: "same" | "similar";
}

export interface CopycatCandidate {
  name: string;
  symbol: string;
  image?: string;
  imageHash?: string;
  /** When checking an existing token, its own address so it does not match itself. */
  address?: string;
  /** When checking an existing token, its launch position (see CopycatTarget.launchIndex). */
  launchIndex?: number;
  /** When checking an existing token, its launch time in unix seconds. */
  createdAt?: string;
  /** When checking an existing token, the factory that launched it. */
  factory?: string;
}

type LaunchOrder = { launchIndex?: number; createdAt?: string; factory?: string };

function finiteIndex(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function seconds(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value.trim())) return null;
  try {
    return BigInt(value.trim());
  } catch {
    return null;
  }
}

/**
 * Negative when a launched before b, positive when a launched after b, 0 when they launched
 * together, null when the order is unknown. Launch time decides, because several factories can be
 * listed together; the list position only breaks ties (or fills in) within one factory.
 */
export function compareLaunchOrder(a: LaunchOrder, b: LaunchOrder): number | null {
  const at = seconds(a.createdAt);
  const bt = seconds(b.createdAt);
  const timed = at !== null && bt !== null;
  if (timed && at !== bt) return at < bt ? -1 : 1;
  const ai = finiteIndex(a.launchIndex);
  const bi = finiteIndex(b.launchIndex);
  const sameFactory = a.factory?.toLowerCase() === b.factory?.toLowerCase();
  if (sameFactory && ai !== null && bi !== null) return ai === bi ? 0 : ai < bi ? -1 : 1;
  return timed ? 0 : null;
}

/**
 * Adds launch order from the token directory to built-in OKPad token labels (hidden test
 * tokens), so those labels follow the same earlier/later rule.
 */
export function withLaunchOrder<T extends CopycatTarget>(targets: readonly T[], directory: readonly CopycatTarget[]): T[] {
  const byAddress = new Map<string, CopycatTarget>();
  for (const row of directory) if (row.address) byAddress.set(row.address.toLowerCase(), row);
  return targets.map((t) => {
    if (t.kind !== "okpad-token" || !t.address) return t;
    const row = byAddress.get(t.address.toLowerCase());
    if (!row) return t;
    return {
      ...t,
      launchIndex: row.launchIndex ?? t.launchIndex,
      createdAt: row.createdAt ?? t.createdAt,
      factory: row.factory ?? t.factory,
    };
  });
}

const HOMOGLYPHS: Record<string, string> = {
  // Cyrillic
  "\u0430": "a", "\u0432": "b", "\u0435": "e", "\u0451": "e", "\u043a": "k", "\u043c": "m", "\u043d": "h", "\u043e": "o", "\u0440": "p",
  "\u0441": "c", "\u0442": "t", "\u0443": "y", "\u0445": "x", "\u0456": "i", "\u0458": "j", "\u0455": "s", "\u0501": "d", "\u051b": "q",
  "\u051d": "w", "\u04cf": "l", "\u04bb": "h", "\u0261": "g",
  // Greek
  "\u03b1": "a", "\u03b2": "b", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03bf": "o", "\u03c1": "p", "\u03c4": "t",
  "\u03c5": "u", "\u03c7": "x", "\u03f2": "c",
  // Other Latin look-alikes
  "\u0131": "i", "\u0142": "l", "\u00f8": "o", "\u0111": "d",
};

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };

const ZERO_WIDTH_RE = /[\u200B-\u200F\u2060-\u2064\uFEFF]/g;
const SUFFIXES = ["official", "token", "inu", "finance", "protocol"];

/** Normalizes a name or ticker for comparison. Returns "" when nothing comparable remains. */
export function normalizeLabel(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const text = raw.normalize("NFKC").replace(ZERO_WIDTH_RE, "").toLowerCase();
  let out = "";
  for (const ch of text) {
    const mapped = HOMOGLYPHS[ch] ?? ch;
    out += LEET[mapped] ?? mapped;
  }
  return out.replace(/[^\p{L}\p{N}]/gu, "");
}

function stripSuffix(value: string): string {
  for (const suffix of SUFFIXES) {
    if (value.length > suffix.length + 1 && value.endsWith(suffix)) return value.slice(0, -suffix.length);
  }
  return value;
}

/** True when a and b differ by at most one insertion, deletion, substitution or adjacent swap. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diffs: number[] = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs.push(i);
    if (diffs.length === 1) return true;
    if (diffs.length === 2 && diffs[1] === diffs[0] + 1) {
      const [i, j] = diffs;
      return a[i] === b[j] && a[j] === b[i];
    }
    return false;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else {
      return false;
    }
  }
  return true;
}

const IPFS_GATEWAYS = [
  "ipfs.io", "gateway.pinata.cloud", "cloudflare-ipfs.com", "dweb.link", "w3s.link", "nftstorage.link",
  "4everland.io", "gateway.lighthouse.storage",
];

/**
 * Normalizes an artwork reference so the same image served from different IPFS gateways,
 * or written as ipfs://, compares equal. Returns "" for empty or invalid input.
 */
export function normalizeImageRef(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value) return "";
  const ipfsMatch = value.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i);
  if (ipfsMatch) return "ipfs:" + ipfsMatch[1].replace(/^\/+/, "").split(/[?#]/)[0];
  const arMatch = value.match(/^ar:\/\/(.+)$/i);
  if (arMatch) return "ar:" + arMatch[1].split(/[?#]/)[0];
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    const ipfsPath = path.match(/^\/ipfs\/(.+)$/);
    if (
      ipfsPath &&
      (IPFS_GATEWAYS.includes(host) || host.endsWith(".ipfs.dweb.link") || host.endsWith(".ipfs.w3s.link") || host.endsWith(".ipfs.4everland.io"))
    ) {
      return "ipfs:" + ipfsPath[1];
    }
    const subdomain = host.match(/^([a-z0-9]+)\.ipfs\.(dweb\.link|w3s\.link|4everland\.io)$/);
    if (subdomain) return "ipfs:" + subdomain[1] + (path === "/" ? "" : path);
    const cleanPath = path.length > 1 ? path.replace(/\/+$/, "") : path;
    return host + cleanPath + url.search;
  } catch {
    return "";
  }
}

function labelOf(target: CopycatTarget): string {
  if (target.name && target.symbol && target.name !== target.symbol) return target.name + " (" + target.symbol + ")";
  return target.name || target.symbol;
}

function compareLabel(input: string, targetValue: string): "same" | "similar" | null {
  if (!input || !targetValue) return null;
  if (input === targetValue) return "same";
  const a = stripSuffix(input);
  const b = stripSuffix(targetValue);
  if (a && a === b) return "same";
  // One-character changes only count for labels of 5+ characters: 4-letter tickers like USDC, USDG and USDT are different coins.
  if (a.length >= 5 && b.length >= 5 && withinOneEdit(a, b)) return "similar";
  return null;
}

/**
 * Finds every way the candidate copies an existing token, quote asset, well-known coin or the
 * OKPad brand. Returns an empty array when nothing matches.
 */
export function findCopycatMatches(candidate: CopycatCandidate, targets: readonly CopycatTarget[]): CopycatMatch[] {
  const matches: CopycatMatch[] = [];
  const seen = new Set<string>();
  const name = normalizeLabel(candidate.name);
  const symbol = normalizeLabel(candidate.symbol);
  const image = normalizeImageRef(candidate.image);
  const imageHash = candidate.imageHash?.trim().toLowerCase() || "";
  const own = candidate.address?.toLowerCase();
  // An existing token is only a copy of tokens launched before it. A token being typed in the
  // launch form (no address) does not exist yet, so every existing token is earlier.
  let ownOrder: LaunchOrder | null = null;
  if (own) {
    const self = targets.find((t) => t.address && t.address.toLowerCase() === own);
    ownOrder = {
      launchIndex: candidate.launchIndex ?? self?.launchIndex,
      createdAt: candidate.createdAt ?? self?.createdAt,
      factory: candidate.factory ?? self?.factory,
    };
  }

  const push = (m: CopycatMatch) => {
    const key = m.field + "|" + m.kind + "|" + m.target.toLowerCase() + "|" + (m.targetAddress ?? "");
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(m);
  };

  for (const target of targets) {
    if (own && target.address && target.address.toLowerCase() === own) continue;
    if (ownOrder && target.kind === "okpad-token") {
      // Skip later tokens, tokens launched at the same moment, and tokens whose order is unknown.
      const order = compareLaunchOrder(target, ownOrder);
      if (order === null || order >= 0) continue;
    }
    const tName = normalizeLabel(target.name);
    const tSymbol = normalizeLabel(target.symbol);
    const label = labelOf(target);

    if (name) {
      const hit = compareLabel(name, tName) ?? (tSymbol.length >= 3 ? compareLabel(name, tSymbol) : null);
      if (hit) push({ field: "name", kind: target.kind, target: label, targetAddress: target.address, match: hit });
    }
    if (symbol) {
      const hit = compareLabel(symbol, tSymbol) ?? (tName.length >= 3 ? compareLabel(symbol, tName) : null);
      if (hit) push({ field: "ticker", kind: target.kind, target: label, targetAddress: target.address, match: hit });
    }
    const tImage = target.image ? normalizeImageRef(target.image) : "";
    const tHash = target.imageHash?.trim().toLowerCase() || "";
    if ((image && tImage && tImage === image) || (imageHash && tHash && tHash === imageHash)) {
      push({ field: "image", kind: target.kind, target: label, targetAddress: target.address, match: "same" });
    }
  }
  const sorted = matches.sort((a, b) => (a.match === b.match ? 0 : a.match === "same" ? -1 : 1));
  // The same coin can be both a quote asset and a well-known coin; show it once per field.
  const shown = new Set<string>();
  return sorted.filter((m) => {
    // "Bitcoin (BTC)" and "BTC" describe the same coin, so key on the ticker in parentheses when present.
    const ticker = m.target.match(/\(([^)]+)\)$/)?.[1] ?? m.target;
    const key = m.field + "|" + normalizeLabel(ticker);
    if (shown.has(key)) return false;
    shown.add(key);
    return true;
  });
}

/** Well-known coins and brands that copycat tokens commonly imitate. */
export const WELL_KNOWN_COINS: readonly CopycatTarget[] = (
  [
    ["Bitcoin", "BTC"], ["Ethereum", "ETH"], ["Solana", "SOL"], ["Tether", "USDT"], ["BNB", "BNB"],
    ["XRP", "XRP"], ["Dogecoin", "DOGE"], ["Cardano", "ADA"], ["TRON", "TRX"], ["Toncoin", "TON"],
    ["Avalanche", "AVAX"], ["Chainlink", "LINK"], ["Polkadot", "DOT"], ["Shiba Inu", "SHIB"],
    ["Pepe", "PEPE"], ["Litecoin", "LTC"], ["Uniswap", "UNI"], ["Bonk", "BONK"], ["dogwifhat", "WIF"],
    ["Official Trump", "TRUMP"], ["Pudgy Penguins", "PENGU"], ["Hyperliquid", "HYPE"], ["OKX", "OKX"],
    ["World Liberty Financial", "WLFI"], ["USD Coin", "USDC"], ["Dai", "DAI"],
  ] as const
).map(([name, symbol]) => ({ kind: "well-known" as const, name, symbol }));

/** The OKPad brand itself. */
export const OKPAD_BRAND: readonly CopycatTarget[] = [{ kind: "okpad-brand", name: "OKPad", symbol: "OKPAD" }];

/**
 * Names and tickers of internal test tokens that are hidden from public lists. They are still
 * OKPad launches, so a new token copying one is flagged too.
 */
export const HIDDEN_TEST_TOKEN_LABELS: readonly CopycatTarget[] = (
  [
    ["V13 Std Smoke", "V13STD", "0x345a50c1178ccc90a9f484f56b153f0651c5b0d0"],
    ["V13 Div Smoke", "V13DIV", "0x76e11840be7d1afa94e8cf9a11f868402e989cab"],
    ["V14 Std Smoke", "V14STD", "0x43d04e777669482c51401bf3305a585f4839e4a0"],
    ["V14 Test Standard", "V14TSTD", "0xfaed1318beda95c48cb07b64d9c3bb84dec51777"],
    ["V14 Test Dividend", "V14TDIV", "0xc79b8adb41873935cf4bd37edef933c6e32b437e"],
    ["V14 Test Taxed", "V14TTAX", "0x3e548e0dad82fb54a339095b9bc0600cbba0a550"],
    ["OKPad V1.2 Verification", "V12TEST", "0xe18e7d6b3f0b981dc5640f6171a7f51915199320"],
    ["OKPad V1.2 Dividends", "V12DIV", "0x3cb07ddfd7356b0bd32341f3d44b5a3a43ef54c8"],
    ["V15 E2E USDC", "V15USD", "0xf23b54765beb6cf53ce9d58d7e2a4e3e0eb0d723"],
    ["V15 E2E DIV", "V15DIV", "0x1c3bc7a3557321b1a1b154ac811610e21cb86be1"],
    ["V15 E2E TAX", "V15TAX", "0x9b3a9c20c583b1f050088fa073cbb634a507badc"],
  ] as const
).map(([name, symbol, address]) => ({ kind: "okpad-token" as const, name, symbol, address }));

export function quoteAssetTargets(
  quotes: readonly { symbol: string; name: string; ticker?: string; address: string }[],
): CopycatTarget[] {
  const out: CopycatTarget[] = [];
  for (const q of quotes) {
    out.push({ kind: "quote-asset", name: q.name, symbol: q.symbol, address: q.address });
    if (q.ticker && q.ticker !== q.symbol) {
      out.push({ kind: "quote-asset", name: q.ticker, symbol: q.ticker, address: q.address });
    }
  }
  return out;
}

const FIELD_LABEL: Record<CopycatField, string> = { name: "name", ticker: "ticker", image: "artwork" };

const KIND_LABEL: Record<CopycatTargetKind, string> = {
  "okpad-token": "the OKPad token",
  "quote-asset": "the quote asset",
  "well-known": "the well-known coin",
  "okpad-brand": "",
};

/** Plain-English warning lines, one per match, for display under the launch form or on a token page. */
export function describeCopycatMatch(match: CopycatMatch): string {
  const field = FIELD_LABEL[match.field];
  const how = match.match === "same" ? "is the same as" : "is very similar to";
  if (match.kind === "okpad-brand") return "The " + field + " " + how + " the OKPad name. This token is not OKPad itself.";
  return "The " + field + " " + how + " " + KIND_LABEL[match.kind] + " " + match.target + ". Check the contract address before trading.";
}
