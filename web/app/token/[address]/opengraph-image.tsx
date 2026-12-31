import { ImageResponse } from "next/og";
import sharp from "sharp";
import { APP_DOMAIN, APP_NAME } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { aboutUsd, formatQuote, formatUsdCompact, pillAddr } from "@/lib/format";
import { identicon } from "@/lib/identicon";
import { downloadPublicImage } from "@/lib/imageHash";
import { parseMetadata } from "@/lib/metadata";
import type { TokenRow } from "@/lib/rpc";
import { getTokenSnapshot } from "@/lib/snapshotCache";
import { tokenFromJson } from "@/lib/snapshotCodec";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "Token name, ticker, artwork and market cap on OKPad";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
// X, Telegram and Discord give up quickly. A card without artwork beats no card.
const TOKEN_MS = 4_000;
const ART_MS = 2_500;
const ART = 406;

const BG = "#06080B";
const INK = "#F5F7FA";
const MUTE = "#9AA2B4";
const GREEN = "#00E38A";

const artCache = new Map<string, string | null>();

/** Artwork as a small square PNG, because the card renderer can't read WebP or animated files. */
async function artwork(url: string | undefined): Promise<string | null> {
  if (!url) return null;
  const known = artCache.get(url);
  if (known !== undefined) return known;
  let data: string | null = null;
  try {
    const bytes = await withDeadline(downloadPublicImage(url), ART_MS);
    if (bytes) {
      const png = await sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize(ART, ART, { fit: "cover" }).png().toBuffer();
      data = "data:image/png;base64," + png.toString("base64");
    }
  } catch {
    return null; // Slow or broken right now. Not remembered, so the next share tries again.
  }
  if (artCache.size >= 40) artCache.delete(artCache.keys().next().value as string);
  artCache.set(url, data);
  return data;
}

function cut(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length <= max ? chars.join("") : chars.slice(0, max - 1).join("") + "…";
}

function Brand() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      <svg width="48" height="44" viewBox="96.04 99.53 208.16 193.45" fill="none">
        <path d="M236.17 140.55 A80.81 80.81 0 1 0 235.9 252.71 L210.85 234.98 A50.7 50.7 0 1 1 211.37 158.46 Z" fill="#FFFFFF" />
        <path d="M303.2 100.53 L255.82 187.48 L217.13 162.47 Z M205.72 162.92 L252.99 196.37 L205.54 231 L222.92 196.53 Z M255.62 205.63 L302.57 291.98 L217.21 231.09 Z" fill={GREEN} />
      </svg>
      <span style={{ fontSize: 34, fontWeight: 700 }}>{APP_NAME}</span>
    </div>
  );
}

function Pattern({ address }: { address: string }) {
  const { hue, cells } = identicon(address);
  const cell = ART / 9;
  return (
    <div style={{ display: "flex", position: "relative", width: ART, height: ART, borderRadius: 28, overflow: "hidden", backgroundColor: `hsl(${hue}, 24%, 13%)` }}>
      {cells.map((c) => (
        <div
          key={c.x + "-" + c.y}
          style={{ position: "absolute", left: (c.x + 2) * cell, top: (c.y + 2) * cell, width: cell + 0.5, height: cell + 0.5, backgroundColor: `hsl(${hue}, 42%, 46%)` }}
        />
      ))}
    </div>
  );
}

function Card({ token, art, address, label }: { token: TokenRow | null; art: string | null; address: string; label: string }) {
  const name = token ? cut(token.name || token.symbol, 34) : label;
  const cap = !token
    ? null
    : token.marketCapUsd > 0
      ? aboutUsd(token) + formatUsdCompact(token.marketCapUsd)
      : `${formatQuote(token.marketCap, token.quoteDecimals)} ${token.quoteSymbol}`;
  return (
    <div
      style={{
        width: size.width,
        height: size.height,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        backgroundColor: BG,
        color: INK,
        padding: "56px 64px 48px",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", gap: 56, height: ART }}>
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art} alt="" width={ART} height={ART} style={{ borderRadius: 28 }} />
        ) : (
          <Pattern address={address || "0x0"} />
        )}
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: name.length > 22 ? 50 : name.length > 13 ? 62 : 76, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.02em" }}>{name}</span>
            {token ? <span style={{ fontSize: 38, color: MUTE, marginTop: 12 }}>{cut(token.symbol.replace(/^\$/, ""), 16)}</span> : null}
          </div>
          {cap ? (
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 28, color: MUTE }}>Market cap</span>
              <span style={{ fontSize: cap.length > 9 ? 72 : 104, fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.03em" }}>{cap}</span>
            </div>
          ) : null}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Brand />
        <span style={{ fontSize: 26, color: MUTE }}>
          {APP_DOMAIN}
          {address ? `/token/${pillAddr(address)}` : ""}
        </span>
      </div>
    </div>
  );
}

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const raw = decodeURIComponent((await params).address).trim();
  const address = ADDRESS.test(raw) ? raw : "";
  const snapshot = address ? await withDeadline(getTokenSnapshot("mainnet", address), TOKEN_MS).catch(() => null) : null;
  const token = snapshot?.token ? tokenFromJson(snapshot.token) : null;
  const art = await artwork(token ? parseMetadata(token.metadataURI).image : undefined);
  // "Token on OKPad" is only for a token that could not be read in time, never for a fake or unknown one.
  const label = snapshot?.impersonation ? "Unofficial token" : snapshot || !address ? "Token not found" : "Token on OKPad";
  return new ImageResponse(<Card token={token} art={art} address={address} label={label} />, {
    ...size,
    headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
  });
}
