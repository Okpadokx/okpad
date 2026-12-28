import type { Metadata } from "next";
import { TokenView } from "@/components/TokenView";
import { APP_NAME, APP_X_HANDLE } from "@/lib/config";
import { formatUsdCompact, formatUsdPrice, pillAddr } from "@/lib/format";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const dynamic = "force-dynamic";

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/i;
// Link crawlers (X, Telegram, Discord) give up quickly, so never block metadata on a slow RPC.
const METADATA_TIMEOUT_MS = 4_000;

type TokenMeta = {
  name: string;
  symbol: string;
  priceUsd: number;
  marketCapUsd: number;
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
  const snapshot = await withTimeout(getTokenSnapshot("mainnet", address), METADATA_TIMEOUT_MS);
  if (!snapshot?.token) return null;
  const token = tokenFromJson(snapshot.token);
  return {
    name: token.name?.trim() || token.symbol,
    symbol: token.symbol.replace(/^\$/u, ""),
    priceUsd: Number(token.priceUsd),
    marketCapUsd: Number(token.marketCapUsd),
  };
}

function cleanNumber(text: string): string {
  // Guard against scientific notation ever leaking into a share preview.
  return /e[+-]?\d/iu.test(text) ? "$0" : text;
}

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  const raw = typeof address === "string" ? decodeURIComponent(address).trim() : "";
  const isValid = ADDR_RE.test(raw);
  const url = isValid ? `/token/${raw}` : "/token";

  const meta = isValid ? await loadTokenMeta(raw) : null;

  let title: string;
  let description: string;
  if (meta) {
    const symbol = `$${meta.symbol}`;
    title = `${meta.name} (${symbol}) · Trade on ${APP_NAME}`;
    const parts: string[] = [];
    if (Number.isFinite(meta.priceUsd) && meta.priceUsd > 0) {
      parts.push(`Live price ${cleanNumber(formatUsdPrice(meta.priceUsd))}`);
    }
    if (Number.isFinite(meta.marketCapUsd) && meta.marketCapUsd > 0) {
      parts.push(`Market cap ${cleanNumber(formatUsdCompact(meta.marketCapUsd))}`);
    }
    parts.push(`Trade ${symbol} directly on Uniswap V3 on X Layer Mainnet.`);
    description = parts.join(" · ");
  } else {
    const label = isValid ? pillAddr(raw) : "Token";
    title = `${label} · Trade on ${APP_NAME}`;
    description = `Trade ${label} directly on Uniswap V3 on X Layer Mainnet with ${APP_NAME}.`;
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
  const raw = typeof address === "string" ? decodeURIComponent(address) : "";
  let initialSnapshot = null;
  if (ADDR_RE.test(raw)) {
    try {
      initialSnapshot = await getTokenSnapshot("mainnet", raw);
    } catch {
      initialSnapshot = null;
    }
  }
  return <TokenView rawAddress={raw} initialSnapshot={initialSnapshot} />;
}
