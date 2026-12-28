import { ImageResponse } from "next/og";
import { APP_DOMAIN, APP_NAME, APP_X_HANDLE } from "@/lib/config";
import { formatUsdCompact, pillAddr } from "@/lib/format";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "OKPad token on X Layer Mainnet";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/i;
const OG_TIMEOUT_MS = 4_000;

const BG = "#06080B";
const PANEL = "#0B0E13";
const BORDER = "#1B212B";
const TEXT = "#F4F6F8";
const MUTED = "#8B95A5";
const EMERALD = "#00E38A";

type PriceParts = { prefix: string; subZeros: string | null; rest: string };

function trimZeros(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "").replace(/\.$/u, "");
}

/** Split a USD price so tiny values render with a drawn subscript zero count (never scientific notation). */
function splitUsdPrice(value: number | null | undefined): PriceParts {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) {
    return { prefix: "—", subZeros: null, rest: "" };
  }
  if (value >= 1) {
    return {
      prefix: `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value >= 100 ? 2 : 4 })}`,
      subZeros: null,
      rest: "",
    };
  }
  if (value >= 0.0001) {
    return { prefix: `$${trimZeros(value.toFixed(value >= 0.01 ? 4 : 6))}`, subZeros: null, rest: "" };
  }
  const fraction = value.toFixed(18).split(".")[1] ?? "";
  let zeros = 0;
  while (zeros < fraction.length && fraction[zeros] === "0") zeros += 1;
  const significant = fraction.slice(zeros, zeros + 4).replace(/0+$/u, "") || "0";
  if (zeros >= 4) return { prefix: "$0.0", subZeros: String(zeros), rest: significant };
  return { prefix: `$0.${"0".repeat(zeros)}${significant}`, subZeros: null, rest: "" };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise.catch(() => null), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function truncateText(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function BrandMark() {
  return (
    <svg width="46" height="46" viewBox="0 0 64 64" fill="none">
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B0E13" stroke="#1B212B" strokeWidth="2" />
      <path d="M32 10.5 51.5 21.8v20.4L32 53.5 12.5 42.2V21.8L32 10.5Z" stroke="#D7DCE6" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M32 18.2 44.8 25.6v14.8L32 47.8 19.2 40.4V25.6L32 18.2Z" fill="#10141C" stroke={EMERALD} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M25.2 32.4 29.6 36.8 39.4 26.6" stroke="#F5F7FA" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PriceValue({ parts, fontSize }: { parts: PriceParts; fontSize: number }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", fontSize, fontWeight: 700, color: TEXT, letterSpacing: "-0.02em", lineHeight: 1.05 }}>
      <span>{parts.prefix}</span>
      {parts.subZeros ? (
        <span
          style={{
            fontSize: Math.round(fontSize * 0.52),
            fontWeight: 600,
            color: MUTED,
            marginTop: Math.round(fontSize * 0.34),
            marginLeft: 2,
            marginRight: 2,
          }}
        >
          {parts.subZeros}
        </span>
      ) : null}
      {parts.rest ? <span>{parts.rest}</span> : null}
    </div>
  );
}

function StatPanel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        gap: 18,
        backgroundColor: PANEL,
        border: `1px solid ${BORDER}`,
        borderRadius: 18,
        padding: "28px 34px",
      }}
    >
      <span style={{ fontSize: 18, fontWeight: 600, color: MUTED, letterSpacing: "0.12em" }}>{label}</span>
      {children}
    </div>
  );
}

type CardData = {
  name: string;
  symbol: string;
  address: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
};

function renderCard(data: CardData | null, rawAddress: string) {
  const symbol = data ? `$${data.symbol.replace(/^\$/u, "")}` : null;
  const name = data ? truncateText(data.name || data.symbol, 28) : "Token on OKPad";
  const price = splitUsdPrice(data?.priceUsd ?? null);
  const mc =
    data && data.marketCapUsd !== null && Number.isFinite(data.marketCapUsd) && data.marketCapUsd > 0
      ? formatUsdCompact(data.marketCapUsd)
      : "—";
  const addr = data ? pillAddr(data.address) : ADDR_RE.test(rawAddress) ? pillAddr(rawAddress) : "";

  return (
    <div
      style={{
        width: size.width,
        height: size.height,
        display: "flex",
        flexDirection: "column",
        backgroundColor: BG,
        color: TEXT,
        fontFamily: "sans-serif",
        padding: "44px 56px 40px",
        position: "relative",
      }}
    >
      <div style={{ position: "absolute", top: 0, left: 0, width: size.width, height: 6, backgroundColor: EMERALD, display: "flex" }} />

      {/* Brand header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 24, borderBottom: `1px solid ${BORDER}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <BrandMark />
          <span style={{ fontSize: 32, fontWeight: 700, color: "#FFFFFF", letterSpacing: "-0.02em" }}>{APP_NAME}</span>
          <span style={{ fontSize: 20, color: "#3A4252" }}>/</span>
          <span style={{ fontSize: 20, color: MUTED }}>{APP_DOMAIN}</span>
        </div>
        <div
          style={{
            display: "flex",
            border: `1px solid ${BORDER}`,
            backgroundColor: PANEL,
            color: "#D7DCE6",
            borderRadius: 10,
            padding: "10px 18px",
            fontSize: 18,
            fontWeight: 600,
          }}
        >
          X Layer Mainnet
        </div>
      </div>

      {/* Token identity */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: 34 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 60, fontWeight: 700, color: "#FFFFFF", letterSpacing: "-0.03em", lineHeight: 1.05 }}>{name}</span>
          <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
            {symbol ? <span style={{ fontSize: 32, fontWeight: 700, color: EMERALD }}>{truncateText(symbol, 16)}</span> : null}
            {addr ? <span style={{ fontSize: 20, color: MUTED }}>{addr}</span> : null}
          </div>
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: "flex", gap: 22, marginTop: 30 }}>
        <StatPanel label="PRICE (USD)">
          <PriceValue parts={price} fontSize={56} />
        </StatPanel>
        <StatPanel label="MARKET CAP (USD)">
          <div style={{ display: "flex", fontSize: 56, fontWeight: 700, color: TEXT, letterSpacing: "-0.02em", lineHeight: 1.05 }}>{mc}</div>
        </StatPanel>
      </div>

      {/* Footer */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "auto", paddingTop: 26 }}>
        <span style={{ fontSize: 22, fontWeight: 600, color: EMERALD }}>Direct Uniswap V3 · X Layer Mainnet</span>
        <span style={{ fontSize: 20, color: MUTED }}>{APP_X_HANDLE}</span>
      </div>
    </div>
  );
}

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const raw = typeof address === "string" ? decodeURIComponent(address).trim() : "";

  let data: CardData | null = null;
  if (ADDR_RE.test(raw)) {
    const snapshot = await withTimeout(getTokenSnapshot("mainnet", raw), OG_TIMEOUT_MS);
    if (snapshot?.token) {
      const token = tokenFromJson(snapshot.token);
      data = {
        name: token.name?.trim() || token.symbol,
        symbol: token.symbol,
        address: token.address,
        priceUsd: Number(token.priceUsd),
        marketCapUsd: Number(token.marketCapUsd),
      };
    }
  }

  return new ImageResponse(renderCard(data, raw), {
    ...size,
    headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
  });
}
