"use client";

import { useId, useState } from "react";
import { resolveImageUrl } from "@/lib/metadata";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic gradient-ring monogram avatar. When a token has no artwork (or it
 * fails to load) we render a rich, color-hashed geometric badge derived from the
 * token address + symbol, so every token keeps a stable, distinctive identity.
 */
export function TokenAvatar({
  symbol,
  address,
  image,
  size = 40,
}: {
  symbol: string;
  address?: string;
  image?: string | null;
  size?: number;
}) {
  const { tx } = useLocale();
  const [failed, setFailed] = useState(false);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const resolved = !failed ? resolveImageUrl(image) : "";
  const seed = `${address || "okpad"}:${symbol || tx(en.TokenAvatar.tkn)}`;
  const hash = hashSeed(seed);
  const hue = hash % 360;
  const hue2 = (hue + 38 + ((hash >>> 9) % 64)) % 360;
  const variant = (hash >>> 17) % 3;
  const mark = (symbol || "?").slice(0, 3).toUpperCase();
  const ring = Math.max(1.5, Math.round(size * 0.045 * 2) / 2);
  const radius = Math.round(size * 0.26);
  const fontSize = Math.max(9, Math.round(size * (mark.length >= 3 ? 0.27 : 0.34)));

  if (resolved) {
    return (
      <div
        className="relative shrink-0 rounded-[26%] p-[1.5px]"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: `linear-gradient(140deg, hsla(${hue} 85% 62% / 0.85), rgba(255,255,255,0.10) 48%, hsla(${hue2} 85% 58% / 0.75))`,
          boxShadow: en.TokenAvatar.n02px10pxRgba0,
        }}
      >
        <div className="h-full w-full overflow-hidden bg-raised" style={{ borderRadius: Math.max(2, radius - 1.5) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolved}
            alt={symbol || tx(en.ReferralsPanel.token)}
            className="h-full w-full object-cover"
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        </div>
      </div>
    );
  }

  const gid = `av-${uid}`;
  return (
    <div
      className="relative shrink-0"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        padding: ring,
        background: `linear-gradient(140deg, hsl(${hue} 92% 64%), hsl(${(hue + hue2) / 2} 80% 52%) 50%, hsl(${hue2} 90% 58%))`,
        boxShadow: `0 2px 12px hsla(${hue} 90% 50% / 0.22), 0 1px 2px rgba(0,0,0,0.5)`,
      }}
      aria-hidden="true"
    >
      <div
        className="relative flex h-full w-full items-center justify-center overflow-hidden"
        style={{
          borderRadius: Math.max(2, radius - ring),
          background: `radial-gradient(120% 120% at 18% 0%, hsl(${hue} 48% 20%) 0%, hsl(${hue} 42% 11%) 55%, #07090d 100%)`,
        }}
      >
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 40 40" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <linearGradient id={`${gid}-g`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={`hsl(${hue} 95% 68%)`} stopOpacity="0.55" />
              <stop offset="100%" stopColor={`hsl(${hue2} 95% 62%)`} stopOpacity="0.12" />
            </linearGradient>
          </defs>
          {variant === 0 ? (
            <>
              <path d="M20 -4 44 20 20 44 -4 20Z" fill="none" stroke={`url(#${gid}-g)`} strokeWidth="1.2" />
              <path d="M20 6 34 20 20 34 6 20Z" fill="none" stroke={`url(#${gid}-g)`} strokeWidth="0.8" opacity="0.7" />
            </>
          ) : null}
          {variant === 1 ? (
            <>
              <path d="M-2 30 30 -2M6 42 42 6M-6 16 16 -6" stroke={`url(#${gid}-g)`} strokeWidth="1.4" />
              <path d="M22 44 44 22" stroke={`url(#${gid}-g)`} strokeWidth="1.4" />
            </>
          ) : null}
          {variant === 2 ? (
            <>
              <path d="M20 2 35.6 11v18L20 38 4.4 29V11Z" fill="none" stroke={`url(#${gid}-g)`} strokeWidth="1.1" />
              <path d="M0 40 40 0" stroke={`url(#${gid}-g)`} strokeWidth="0.8" opacity="0.6" />
            </>
          ) : null}
          <path d="M0 0h40v14C30 10 12 8 0 16Z" fill="#ffffff" opacity="0.05" />
        </svg>
        <span
          className="relative font-display font-bold tracking-tight text-white"
          style={{ fontSize, textShadow: en.TokenAvatar.n01px2pxRgba0 }}
        >
          {mark}
        </span>
      </div>
    </div>
  );
}
