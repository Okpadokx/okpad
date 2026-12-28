import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { isAddress } from "viem";
import { APP_DOMAIN, APP_NAME } from "@/lib/config";
import { formatUsdCompact, pillAddr } from "@/lib/format";
import type { TokenRow } from "@/lib/rpc";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OG_CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=120";
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

type DexParts = {
  prefix: string;
  subZeros: string | null;
  rest: string;
};

function trimZeros(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "").replace(/\.$/u, "");
}

function splitDexNumber(value: number | null | undefined, digits = 4): DexParts {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) {
    return { prefix: "0", subZeros: null, rest: "" };
  }
  if (value >= 1) {
    return {
      prefix: value.toLocaleString("en-US", { maximumFractionDigits: digits }),
      subZeros: null,
      rest: "",
    };
  }
  if (value >= 0.0001) {
    return {
      prefix: trimZeros(value.toFixed(Math.max(digits, 6))),
      subZeros: null,
      rest: "",
    };
  }
  const fixed = value.toFixed(18);
  const fraction = fixed.split(".")[1] ?? "";
  let zeros = 0;
  while (zeros < fraction.length && fraction[zeros] === "0") zeros += 1;
  const significant = fraction.slice(zeros, zeros + 4).replace(/0+$/u, "") || "0";
  if (zeros >= 4) {
    return { prefix: "0.0", subZeros: String(zeros), rest: significant };
  }
  return { prefix: `0.${"0".repeat(zeros)}${significant}`, subZeros: null, rest: "" };
}

function splitUsdPrice(value: number | null | undefined): DexParts {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) {
    return { prefix: "$0", subZeros: null, rest: "" };
  }
  if (value >= 1) {
    return {
      prefix: `$${value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: value >= 100 ? 2 : 4,
      })}`,
      subZeros: null,
      rest: "",
    };
  }
  if (value >= 0.01) {
    return { prefix: `$${trimZeros(value.toFixed(4))}`, subZeros: null, rest: "" };
  }
  const parts = splitDexNumber(value, 4);
  return { prefix: `$${parts.prefix}`, subZeros: parts.subZeros, rest: parts.rest };
}

function splitQuoteAmount(raw: bigint, decimals: number, digits = 4): DexParts {
  const num = Number(raw) / 10 ** decimals;
  return splitDexNumber(num, digits);
}

function formatTaxTag(extraTaxBps: number): string {
  const pct = extraTaxBps / 100;
  const label = Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/u, "");
  return `${label}% Tax`;
}

function monogram(symbol: string): string {
  const clean = symbol.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return (clean || "OK").slice(0, 3);
}

function truncateText(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

function BrandLogo() {
  return (
    <svg width="42" height="42" viewBox="0 0 64 64" fill="none">
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B0D12" stroke="#1C222D" strokeWidth="2" />
      <path d="M32 10.5 51.5 21.8v20.4L32 53.5 12.5 42.2V21.8L32 10.5Z" stroke="#D7DCE6" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M32 18.2 44.8 25.6v14.8L32 47.8 19.2 40.4V25.6L32 18.2Z" fill="#10141C" stroke="#00E599" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M25.2 32.4 29.6 36.8 39.4 26.6" stroke="#F5F7FA" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LockShield() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
      <path d="M8 1.5 13.5 3.6v4.1c0 3-2.1 5-5.5 6.5-3.4-1.5-5.5-3.5-5.5-6.5V3.6L8 1.5Z" stroke="#00E599" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M5.4 8.1 7.2 9.8 10.7 6.2" stroke="#00E599" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DexValue({
  parts,
  fontSize,
  color,
  fontWeight = 700,
  suffix,
}: {
  parts: DexParts;
  fontSize: number;
  color: string;
  fontWeight?: number;
  suffix?: string;
}) {
  const subSize = Math.max(12, Math.round(fontSize * 0.54));
  const subOffset = Math.round(fontSize * 0.32);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "baseline",
        fontSize,
        fontWeight,
        color,
        letterSpacing: fontSize >= 36 ? "-0.02em" : "0",
        lineHeight: 1.08,
      }}
    >
      <span>{parts.prefix}</span>
      {parts.subZeros ? (
        <span
          style={{
            fontSize: subSize,
            fontWeight: 600,
            color: "#8B93A7",
            marginTop: subOffset,
            marginLeft: 1,
            marginRight: 1,
          }}
        >
          {parts.subZeros}
        </span>
      ) : null}
      {parts.rest ? <span>{parts.rest}</span> : null}
      {suffix ? <span style={{ marginLeft: 8 }}>{suffix}</span> : null}
    </div>
  );
}

function renderTokenCard(token: TokenRow) {
  const symbolText = token.symbol.startsWith("$") ? token.symbol : `$${token.symbol}`;
  const priceParts = splitUsdPrice(token.priceUsd);
  const quotePriceParts = splitQuoteAmount(token.price, token.quoteDecimals, 6);
  const quoteMcParts = splitQuoteAmount(token.marketCap, token.quoteDecimals, 2);
  const usdMc = formatUsdCompact(token.marketCapUsd);
  const lpNftId = token.lpNftTokenId > 0n ? token.lpNftTokenId : token.positionId;
  const lpLabel = lpNftId > 0n ? `LP Locked · NFT #${lpNftId.toString()}` : "LP Locked";
  const addrShort = pillAddr(token.address);

  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        backgroundColor: "#06070A",
        color: "#F5F7FA",
        padding: "42px 52px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid #1E2028",
          paddingBottom: 22,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <BrandLogo />
          <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
            <span style={{ fontSize: 28, fontWeight: 700, color: "#FFFFFF", letterSpacing: "-0.02em" }}>
              {APP_NAME}
            </span>
            <span style={{ fontSize: 18, color: "#3A4252" }}>|</span>
            <span style={{ fontSize: 18, color: "#8B909A" }}>{APP_DOMAIN}</span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            border: "1px solid #1E2028",
            backgroundColor: "#0C0D10",
            color: "#D7DCE6",
            borderRadius: 10,
            padding: "9px 18px",
            fontSize: 16,
            fontWeight: 600,
          }}
        >
          X Layer Mainnet · 196
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 26,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div
            style={{
              width: 78,
              height: 78,
              borderRadius: 16,
              backgroundColor: "#0C0D10",
              border: "1px solid #1E2028",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 28,
              fontWeight: 700,
              color: "#FFFFFF",
              letterSpacing: "-0.02em",
            }}
          >
            {monogram(token.symbol)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
              <span
                style={{
                  fontSize: 52,
                  fontWeight: 700,
                  color: "#FFFFFF",
                  letterSpacing: "-0.03em",
                  lineHeight: 1.05,
                }}
              >
                {truncateText(symbolText, 14)}
              </span>
              <span style={{ fontSize: 26, color: "#8B909A", fontWeight: 500 }}>
                {truncateText(token.name, 26)}
              </span>
            </div>
            <span style={{ fontSize: 18, color: "#8B909A", letterSpacing: "0.02em" }}>{addrShort}</span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              border: "1px solid #2A3140",
              backgroundColor: "#10141C",
              color: "#FFFFFF",
              borderRadius: 10,
              padding: "10px 18px",
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            {token.quoteSymbol} Pair
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              border: "1px solid #1E2028",
              backgroundColor: "#0C0D10",
              color: "#D7DCE6",
              borderRadius: 10,
              padding: "10px 18px",
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            {formatTaxTag(token.extraTaxBps)}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 20, marginTop: 28 }}>
        <div
          style={{
            flex: 1,
            backgroundColor: "#0C0D10",
            border: "1px solid #1E2028",
            borderRadius: 14,
            padding: "26px 30px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 600, color: "#8B909A", letterSpacing: "0.08em" }}>
            PRICE (USD)
          </span>
          <DexValue parts={priceParts} fontSize={48} color="#FFFFFF" />
          <DexValue
            parts={quotePriceParts}
            fontSize={18}
            color="#8B909A"
            fontWeight={500}
            suffix={token.quoteSymbol}
          />
        </div>

        <div
          style={{
            flex: 1,
            backgroundColor: "#0C0D10",
            border: "1px solid #1E2028",
            borderRadius: 14,
            padding: "26px 30px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 600, color: "#8B909A", letterSpacing: "0.08em" }}>
            MARKET CAP (USD)
          </span>
          <div
            style={{
              display: "flex",
              fontSize: 48,
              fontWeight: 700,
              color: "#FFFFFF",
              letterSpacing: "-0.02em",
              lineHeight: 1.08,
            }}
          >
            {usdMc}
          </div>
          <DexValue
            parts={quoteMcParts}
            fontSize={18}
            color="#8B909A"
            fontWeight={500}
            suffix={token.quoteSymbol}
          />
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #1E2028",
          paddingTop: 20,
          marginTop: 26,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              border: "1px solid rgba(0, 229, 153, 0.35)",
              backgroundColor: "rgba(0, 229, 153, 0.08)",
              color: "#00E599",
              borderRadius: 8,
              padding: "8px 16px",
              fontSize: 17,
              fontWeight: 600,
            }}
          >
            <LockShield />
            <span>{lpLabel}</span>
          </div>
          <span style={{ fontSize: 16, color: "#8B909A" }}>Uniswap V3 1% · No Mint · No Pause</span>
        </div>

        <span style={{ fontSize: 16, color: "#8B909A" }}>
          {APP_DOMAIN}/token/{addrShort}
        </span>
      </div>
    </div>
  );
}

function renderFallbackCard(rawAddress: string) {
  const displayAddr = isAddress(rawAddress) ? pillAddr(rawAddress) : null;
  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        backgroundColor: "#06070A",
        color: "#F5F7FA",
        padding: "46px 56px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid #1E2028",
          paddingBottom: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <BrandLogo />
          <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
            <span style={{ fontSize: 28, fontWeight: 700, color: "#FFFFFF" }}>{APP_NAME}</span>
            <span style={{ fontSize: 18, color: "#3A4252" }}>|</span>
            <span style={{ fontSize: 18, color: "#8B909A" }}>{APP_DOMAIN}</span>
          </div>
        </div>
        <div
          style={{
            display: "flex",
            border: "1px solid #1E2028",
            backgroundColor: "#0C0D10",
            color: "#D7DCE6",
            borderRadius: 10,
            padding: "9px 18px",
            fontSize: 16,
            fontWeight: 600,
          }}
        >
          X Layer Mainnet · 196
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <span style={{ fontSize: 48, fontWeight: 700, color: "#FFFFFF", letterSpacing: "-0.03em", lineHeight: 1.1 }}>
          Direct Uniswap V3 launches on X Layer
        </span>
        <span style={{ fontSize: 22, color: "#8B909A" }}>
          {displayAddr
            ? `Token ${displayAddr} · Permanent LP lock with on-chain Uniswap V3 liquidity.`
            : "Permanent LP lock with on-chain Uniswap V3 liquidity."}
        </span>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #1E2028",
          paddingTop: 22,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            border: "1px solid rgba(0, 229, 153, 0.35)",
            backgroundColor: "rgba(0, 229, 153, 0.08)",
            color: "#00E599",
            borderRadius: 8,
            padding: "8px 16px",
            fontSize: 17,
            fontWeight: 600,
          }}
        >
          <LockShield />
          <span>LP Locked</span>
        </div>
        <span style={{ fontSize: 16, color: "#8B909A" }}>{APP_DOMAIN}</span>
      </div>
    </div>
  );
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const raw = typeof address === "string" ? decodeURIComponent(address).trim() : "";
  const chainParam = request.nextUrl.searchParams.get("chain");
  const chain = chainParam === "testnet" ? "testnet" : "mainnet";

  let token: TokenRow | null = null;
  if (isAddress(raw)) {
    try {
      const snapshot = await getTokenSnapshot(chain, raw);
      if (snapshot.token) {
        token = tokenFromJson(snapshot.token);
      }
    } catch {
      token = null;
    }
  }

  return new ImageResponse(token ? renderTokenCard(token) : renderFallbackCard(raw), {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    headers: {
      "Cache-Control": OG_CACHE_CONTROL,
    },
  });
}
