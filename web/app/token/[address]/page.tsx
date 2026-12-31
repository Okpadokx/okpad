import { localizedPath } from "@/lib/i18n/server";
import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAddress } from "viem";
import { TokenView } from "@/components/TokenView";
import { APP_NAME, APP_X_HANDLE } from "@/lib/config";
import { aboutUsd, formatUsdCompact, formatUsdPrice, pillAddr } from "@/lib/format";
import { findToken } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";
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
  /** "~" when the dollar amounts are estimates. */
  about: string;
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

/** "absent" and "fake" are certain answers. Null means X Layer could not say in time. */
async function loadTokenMeta(address: string): Promise<TokenMeta | "absent" | "fake" | null> {
  const found = await withTimeout(lookUp(address), METADATA_TIMEOUT_MS);
  const snapshot = found?.snapshot;
  if (snapshot?.impersonation) return "fake";
  if (!snapshot?.token) return found?.check === "unknown" ? "absent" : null;
  const token = tokenFromJson(snapshot.token);
  return {
    name: token.name?.trim() || token.symbol,
    symbol: token.symbol.replace(/^\$/u, ""),
    priceUsd: Number(token.priceUsd),
    marketCapUsd: Number(token.marketCapUsd),
    about: aboutUsd(token),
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
  const url = await localizedPath(`/token/${raw}`);
  const meta = await loadTokenMeta(raw);
  // A shared link must never read "Trade this on OKPad" for something that can't be traded here.
  if (meta === "absent") return { title: `Token not found | ${APP_NAME}` };
  if (meta === "fake") {
    const title = `Unofficial token | ${APP_NAME}`;
    const description = `A token that pretends to be from ${APP_NAME}. It is hidden from lists and can't be traded here.`;
    return {
      title,
      description,
      alternates: { canonical: url },
      robots: { index: false },
      openGraph: { title, description, url, siteName: APP_NAME, type: "website" },
      twitter: { card: "summary_large_image", title, description, site: APP_X_HANDLE },
    };
  }

  let title: string;
  let description: string;
  if (meta) {
    const symbol = `$${meta.symbol}`;
    title = `${meta.name} (${symbol}) · Trade on ${APP_NAME}`;
    const parts: string[] = [];
    if (Number.isFinite(meta.priceUsd) && meta.priceUsd > 0) {
      parts.push(`Live price ${meta.about}${cleanNumber(formatUsdPrice(meta.priceUsd))}`);
    }
    if (Number.isFinite(meta.marketCapUsd) && meta.marketCapUsd > 0) {
      parts.push(`Market cap ${meta.about}${cleanNumber(formatUsdCompact(meta.marketCapUsd))}`);
    }
    parts.push(`Trade ${symbol} on ${APP_NAME}.`);
    description = parts.join(" · ");
  } else {
    const label = pillAddr(raw);
    title = `${label} · Trade on ${APP_NAME}`;
    description = `Trade ${label} on ${APP_NAME}.`;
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
