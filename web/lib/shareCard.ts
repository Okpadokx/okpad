import { okpadBrandWarning } from "./brandWarning.ts";
import { APP_DOMAIN, APP_NAME, APP_SITE_URL, APP_X_HANDLE } from "./config.ts";
import { formatQuote, formatUsdCompact, tokenPriceText } from "./format.ts";
import { isOfficialToken } from "./impersonation.ts";
import { cleanDisplayText } from "./tokenText.ts";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const STATIC_OG_IMAGE = "/og.jpg?v=151";
export const TOKEN_CARD_CACHE = "public, s-maxage=60, stale-while-revalidate=300";
export const SITE_CARD_CACHE = "public, s-maxage=3600, stale-while-revalidate=86400";
export const TOKEN_CARD_FRESH_MS = 60_000;
export const SITE_CARD_FRESH_MS = 3_600_000;

export type SiteSharePage = "home" | "launch" | "docs";

export type TokenShareSource = {
  name: string;
  symbol: string;
  priceUsd: number;
  price: bigint;
  quoteDecimals: number;
  quoteSymbol: string;
  marketCap: bigint;
  marketCapUsd: number;
  totalSupply: bigint;
  tokenDecimals: number;
  volumeOkb: bigint;
  volume24hUsd: number;
  txns24h: { buys: number; sells: number };
  /** Set when the token uses the OKPad name or links but is not the official token. */
  brandWarning?: { label: string } | null;
  address?: string;
  metadataURI?: string;
};

export type TokenShareCopy = {
  name: string;
  ticker: string;
  price: string;
  marketCap: string;
  note: string;
  warning: string;
  title: string;
  description: string;
};

export type SiteShareCopy = {
  page: SiteSharePage;
  kicker: string;
  title: string;
  line: string;
  description: string;
};

/** New generated cards stay off until SHARE_CARDS=on. */
export function shareCardsEnabled(value: string | undefined = process.env.SHARE_CARDS): boolean {
  return (value || "").trim().toLowerCase() === "on";
}

export function isSiteSharePage(value: string | null | undefined): value is SiteSharePage {
  return value === "home" || value === "launch" || value === "docs";
}

export function tokenHasTrades(token: Pick<TokenShareSource, "txns24h" | "volumeOkb" | "volume24hUsd">): boolean {
  const trades = (token.txns24h?.buys ?? 0) + (token.txns24h?.sells ?? 0);
  return trades > 0 || token.volumeOkb > 0n || token.volume24hUsd > 0;
}

function tickerOf(symbol: string): string {
  return cleanDisplayText(symbol.replace(/^\$/u, ""), 16) || "TOKEN";
}

function nameOf(name: string, ticker: string): string {
  return cleanDisplayText(name, 34) || ticker;
}

function marketCapText(token: TokenShareSource): string {
  if (Number.isFinite(token.marketCapUsd) && token.marketCapUsd > 0) return formatUsdCompact(token.marketCapUsd);
  if (token.marketCap > 0n) return `${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`;
  return "No market cap yet";
}

function priceText(token: TokenShareSource): string {
  const text = tokenPriceText(token);
  return /e[+-]?\d/iu.test(text) ? "No price yet" : text;
}

/** Use the snapshot label when it is present. Otherwise recompute it, or refuse the card. */
export function tokenShareWarning(token: TokenShareSource, address = ""): string {
  const supplied = token.brandWarning?.label?.trim() || "";
  if (supplied) return supplied;
  if (typeof token.metadataURI !== "string") {
    throw new Error("Share card brand warning could not be checked");
  }
  const own = token.address || address;
  if (isOfficialToken(own)) return "";
  return okpadBrandWarning({
    address: own,
    name: token.name,
    symbol: token.symbol,
    metadataURI: token.metadataURI,
  })?.label ?? "";
}

export function tokenShareCopy(token: TokenShareSource | null, address = ""): TokenShareCopy {
  if (!token) {
    const label = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "Token";
    return {
      name: "Token on OKPad",
      ticker: label,
      price: "No price yet",
      marketCap: "No market cap yet",
      note: "",
      warning: "",
      title: `${label} · Trade on ${APP_NAME}`,
      description: `Trade ${label} on ${APP_NAME}.`,
    };
  }
  const ticker = tickerOf(token.symbol);
  const name = nameOf(token.name, ticker);
  const price = priceText(token);
  const marketCap = marketCapText(token);
  const traded = tokenHasTrades(token);
  const note = traded ? "" : "No trades yet";
  const warning = tokenShareWarning(token, address);
  const symbol = `$${ticker}`;
  const title = `${name} (${symbol}) · Trade on ${APP_NAME}`;
  const parts: string[] = [];
  if (price !== "No price yet") parts.push(`Price ${price}`);
  if (marketCap !== "No market cap yet") parts.push(`Market cap ${marketCap}`);
  if (!traded) parts.push("No trades yet");
  if (warning) parts.push(warning);
  parts.push(`Trade ${symbol} on ${APP_NAME}.`);
  return { name, ticker, price, marketCap, note, warning, title, description: parts.join(" · ") };
}

export function siteShareCopy(page: SiteSharePage): SiteShareCopy {
  if (page === "launch") {
    return {
      page,
      kicker: APP_NAME,
      title: "Launch a token on X Layer",
      line: "Create a market with liquidity locked from the first block.",
      description: "Launch your own token on X Layer. Liquidity is locked from the first block.",
    };
  }
  if (page === "docs") {
    return {
      page,
      kicker: APP_NAME,
      title: "Docs",
      line: "How to launch, what it costs, how rewards work, and the risks.",
      description: "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks.",
    };
  }
  return {
    page: "home",
    kicker: APP_NAME,
    title: "Launch and trade tokens on X Layer",
    line: "Liquidity is locked from the first block.",
    description: "Launch your own token on X Layer, or trade the ones other people made. Liquidity is locked from the first block.",
  };
}

export function siteSharePath(page: SiteSharePage): string {
  if (page === "launch") return "/?tab=launch";
  if (page === "docs") return "/docs";
  return "/";
}

export function siteOgImageUrl(page: SiteSharePage, enabled = shareCardsEnabled()): string {
  return enabled ? `/api/og/site?page=${page}` : STATIC_OG_IMAGE;
}

export function tokenOgImageUrl(address: string, enabled = shareCardsEnabled()): string {
  return enabled ? `/api/og/token/${address}` : `/token/${address}/opengraph-image`;
}

export function shareMetadata(input: {
  title: string;
  description: string;
  url: string;
  image: string;
  alt: string;
}) {
  return {
    title: input.title,
    description: input.description,
    alternates: { canonical: input.url },
    openGraph: {
      title: input.title,
      description: input.description,
      url: input.url,
      siteName: APP_NAME,
      type: "website" as const,
      images: [{ url: input.image, width: OG_WIDTH, height: OG_HEIGHT, alt: input.alt }],
    },
    twitter: {
      card: "summary_large_image" as const,
      site: APP_X_HANDLE,
      title: input.title,
      description: input.description,
      images: [input.image],
    },
  };
}

export function absoluteShareUrl(path: string): string {
  return new URL(path, APP_SITE_URL).toString();
}

export { APP_DOMAIN, APP_NAME };
