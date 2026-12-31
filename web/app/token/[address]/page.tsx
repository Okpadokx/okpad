import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAddress } from "viem";
import { TokenView } from "@/components/TokenView";
import { APP_NAME, APP_X_HANDLE } from "@/lib/config";
import { formatUsdCompact, formatUsdPrice, pillAddr } from "@/lib/format";
import { findToken } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";
import { shareCardsEnabled, shareMetadata, tokenOgImageUrl, tokenShareCopy } from "@/lib/shareCard";
import { addressFromPath } from "@/lib/tokenLookup";

export const dynamic = "force-dynamic";

/** One lookup per request, shared by the page and its metadata. */
const lookUp = cache((address: string) => findToken("mainnet", address));

// Link crawlers (X, Telegram, Discord) give up quickly, so never block metadata on a slow RPC.
const METADATA_TIMEOUT_MS = 4_000;

type TokenMeta = {
  name: string;
  symbol: string;
  priceUsd: number;
  marketCapUsd: number;
  price: bigint;
  quoteDecimals: number;
  quoteSymbol: string;
  marketCap: bigint;
  totalSupply: bigint;
  tokenDecimals: number;
  volumeOkb: bigint;
  volume24hUsd: number;
  txns24h: { buys: number; sells: number };
  brandWarning?: { label: string } | null;
  address?: string;
  metadataURI?: string;
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise.catch(() => null), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function loadTokenMeta(address: string): Promise<TokenMeta | null> {
  const snapshot = (await withTimeout(lookUp(address), METADATA_TIMEOUT_MS))?.snapshot;
  if (!snapshot?.token) return null;
  const token = tokenFromJson(snapshot.token);
  return {
    name: token.name?.trim() || token.symbol,
    symbol: token.symbol.replace(/^\$/u, ""),
    priceUsd: Number(token.priceUsd),
    marketCapUsd: Number(token.marketCapUsd),
    price: token.price,
    quoteDecimals: token.quoteDecimals,
    quoteSymbol: token.quoteSymbol,
    marketCap: token.marketCap,
    totalSupply: token.totalSupply,
    tokenDecimals: token.tokenDecimals,
    volumeOkb: token.volumeOkb,
    volume24hUsd: Number(token.volume24hUsd),
    txns24h: token.txns24h,
    brandWarning: token.brandWarning,
    address: token.address,
    metadataURI: token.metadataURI,
  };
}

function cleanNumber(text: string): string {
  // Guard against scientific notation ever leaking into a share preview.
  return /e[+-]?\d/iu.test(text) ? "$0" : text;
}

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  const wanted = addressFromPath(address);
  // The page itself answers with a 404 for these.
  if (!wanted) return { title: `Token not found | ${APP_NAME}` };
  const raw = getAddress(wanted);
  const url = `/token/${raw}`;
  const meta = await loadTokenMeta(raw);

  let title: string;
  let description: string;
  if (shareCardsEnabled()) {
    const copy = tokenShareCopy(meta, raw);
    title = copy.title;
    description = copy.description;
  } else if (meta) {
    const symbol = `$${meta.symbol}`;
    title = `${meta.name} (${symbol}) · Trade on ${APP_NAME}`;
    const parts: string[] = [];
    if (Number.isFinite(meta.priceUsd) && meta.priceUsd > 0) {
      parts.push(`Live price ${cleanNumber(formatUsdPrice(meta.priceUsd))}`);
    }
    if (Number.isFinite(meta.marketCapUsd) && meta.marketCapUsd > 0) {
      parts.push(`Market cap ${cleanNumber(formatUsdCompact(meta.marketCapUsd))}`);
    }
    parts.push(`Trade ${symbol} on ${APP_NAME}.`);
    description = parts.join(" · ");
  } else {
    const label = pillAddr(raw);
    title = `${label} · Trade on ${APP_NAME}`;
    description = `Trade ${label} on ${APP_NAME}.`;
  }

  if (shareCardsEnabled()) {
    return shareMetadata({
      title,
      description,
      url,
      image: tokenOgImageUrl(raw),
      alt: `${title}`,
    });
  }

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: APP_NAME,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      site: APP_X_HANDLE,
    },
  };
}

export default async function TokenAddressPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const wanted = addressFromPath(address);
  if (!wanted) notFound();
  const found = await lookUp(getAddress(wanted)).catch(() => null);
  // Only a clear "never launched here" from the launchpad is a 404. If the network can't answer,
  // the page still loads and tries again in the browser.
  if (found && !found.snapshot.token && found.check === "unknown") notFound();
  return <TokenView rawAddress={getAddress(wanted)} initialSnapshot={found?.snapshot ?? null} />;
}
