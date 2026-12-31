import React from "react";
import { identicon } from "./identicon.ts";
import { APP_DOMAIN, APP_NAME, OG_HEIGHT, OG_WIDTH, type SiteShareCopy, type TokenShareCopy } from "./shareCard.ts";

const BG = "#090A0C";
const INK = "#F7F9FC";
const MUTE = "#9AA3B2";
const LINE = "rgba(230, 235, 242, 0.14)";
const GREEN = "#00E38A";
const ART = 320;

function Brand() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
      <svg width="42" height="39" viewBox="96.04 99.53 208.16 193.45" fill="none">
        <path d="M236.17 140.55 A80.81 80.81 0 1 0 235.9 252.71 L210.85 234.98 A50.7 50.7 0 1 1 211.37 158.46 Z" fill="#FFFFFF" />
        <path d="M303.2 100.53 L255.82 187.48 L217.13 162.47 Z M205.72 162.92 L252.99 196.37 L205.54 231 L222.92 196.53 Z M255.62 205.63 L302.57 291.98 L217.21 231.09 Z" fill={GREEN} />
      </svg>
      <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.03em" }}>{APP_NAME}</span>
    </div>
  );
}

function Pattern({ address }: { address: string }) {
  const { hue, cells } = identicon(address || "0x0");
  const cell = ART / 9;
  return (
    <div style={{ display: "flex", position: "relative", width: ART, height: ART, backgroundColor: `hsl(${hue}, 18%, 12%)` }}>
      {cells.map((c) => (
        <div
          key={c.x + "-" + c.y}
          style={{ position: "absolute", left: (c.x + 2) * cell, top: (c.y + 2) * cell, width: cell + 0.5, height: cell + 0.5, backgroundColor: `hsl(${hue}, 28%, 42%)` }}
        />
      ))}
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", minWidth: 220 }}>
      <span style={{ fontSize: 22, color: MUTE }}>{label}</span>
      <span style={{ fontSize: value.length > 12 ? 40 : 52, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 8 }}>{value}</span>
    </div>
  );
}

export function TokenShareCard({ copy, art, address }: { copy: TokenShareCopy; art: string | null; address: string }) {
  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        backgroundColor: BG,
        color: INK,
        padding: "52px 60px 44px",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", gap: 48, alignItems: "stretch" }}>
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art} alt="" width={ART} height={ART} />
        ) : (
          <Pattern address={address} />
        )}
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-between", paddingTop: 4, paddingBottom: 4 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: copy.name.length > 22 ? 46 : copy.name.length > 14 ? 56 : 64, fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.03em" }}>
              {copy.name}
            </span>
            <span style={{ fontSize: 30, color: MUTE, marginTop: 10 }}>${copy.ticker}</span>
            {copy.warning ? <span style={{ fontSize: 22, fontWeight: 600, color: "#FDE68A", marginTop: 14 }}>{copy.warning}</span> : null}
            {copy.note ? <span style={{ fontSize: 22, color: MUTE, marginTop: 14 }}>{copy.note}</span> : null}
          </div>
          <div style={{ display: "flex", gap: 56 }}>
            <Figure label="Price" value={copy.price} />
            <Figure label="Market cap" value={copy.marketCap} />
          </div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `1px solid ${LINE}`, paddingTop: 22 }}>
        <Brand />
        <span style={{ fontSize: 22, color: MUTE }}>{APP_DOMAIN}</span>
      </div>
    </div>
  );
}

export function SiteShareCard({ copy }: { copy: SiteShareCopy }) {
  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        backgroundColor: BG,
        color: INK,
        padding: "56px 64px 48px",
        fontFamily: "sans-serif",
      }}
    >
      <Brand />
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 980 }}>
        <span style={{ fontSize: copy.title.length > 28 ? 58 : 68, fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.035em" }}>{copy.title}</span>
        <span style={{ fontSize: 28, color: MUTE, marginTop: 22, lineHeight: 1.35 }}>{copy.line}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `1px solid ${LINE}`, paddingTop: 22 }}>
        <span style={{ fontSize: 22, color: MUTE }}>{APP_DOMAIN}</span>
        <span style={{ fontSize: 22, color: MUTE }}>X Layer</span>
      </div>
    </div>
  );
}
