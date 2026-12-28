"use client";

import { useState } from "react";
import { resolveImageUrl } from "@/lib/metadata";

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
  const [failed, setFailed] = useState(false);
  const resolved = !failed ? resolveImageUrl(image) : "";
  const seed = `${address || "okpad"}:${symbol || "TKN"}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 33 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const mark = (symbol || "?").slice(0, 3).toUpperCase();

  if (resolved) {
    return (
      <div
        className="relative shrink-0 overflow-hidden rounded-lg border border-line bg-raised"
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolved}
          alt={symbol || "Token"}
          className="h-full w-full object-cover"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line font-display text-[11px] font-semibold tracking-wide text-ink"
      style={{
        width: size,
        height: size,
        background: `hsl(${hue} 18% 12%)`,
      }}
      aria-hidden="true"
    >
      <span className="relative tabular">{mark}</span>
    </div>
  );
}
