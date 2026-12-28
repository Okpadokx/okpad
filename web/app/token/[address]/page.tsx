import type { Metadata } from "next";
import { TokenView } from "@/components/TokenView";
import { APP_NAME } from "@/lib/config";
import { formatQuote, formatUsdCompact, formatUsdPrice, pillAddr } from "@/lib/format";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const dynamic = "force-dynamic";

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/i;

function formatTaxLabel(extraTaxBps: number): string {
  const pct = extraTaxBps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/u, "")}% Tax`;
}

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  const raw = typeof address === "string" ? decodeURIComponent(address).trim() : "";
  const isValid = ADDR_RE.test(raw);
  const ogImage = isValid ? `/api/og/token/${raw}` : `/api/og/token/${encodeURIComponent(raw || "unknown")}`;

  if (isValid) {
    try {
      const snapshot = await getTokenSnapshot("mainnet", raw);
      if (snapshot.token) {
        const token = tokenFromJson(snapshot.token);
        const symbol = token.symbol.startsWith("$") ? token.symbol : `$${token.symbol}`;
        const usdMc = formatUsdCompact(token.marketCapUsd);
        const usdPrice = formatUsdPrice(token.priceUsd);
        const quoteMc = `${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`;
        const title = `${symbol} (${token.name}) · ${usdMc} MC | ${APP_NAME}`;
        const description = `${symbol} on X Layer Mainnet. Price ${usdPrice} · Market Cap ${usdMc} (${quoteMc}) · ${token.quoteSymbol} pair · ${formatTaxLabel(token.extraTaxBps)} · LP Locked Forever.`;
        return {
          title,
          description,
          openGraph: {
            title,
            description,
            type: "website",
            siteName: APP_NAME,
            url: `/token/${raw}`,
            images: [{ url: ogImage, width: 1200, height: 630, alt: `${symbol} on ${APP_NAME}` }],
          },
          twitter: {
            card: "summary_large_image",
            title,
            description,
            images: [ogImage],
          },
        };
      }
    } catch {
      // Fall back to generic token metadata when RPC is unavailable.
    }
  }

  const label = isValid ? pillAddr(raw) : "Token";
  const title = `${label} | ${APP_NAME}`;
  const description = `Trade ${label} on X Layer Mainnet with locked Uniswap V3 liquidity on ${APP_NAME}.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: APP_NAME,
      url: isValid ? `/token/${raw}` : "/token",
      images: [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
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
