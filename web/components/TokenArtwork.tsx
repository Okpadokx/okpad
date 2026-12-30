"use client";

import { useState } from "react";
import { identicon } from "@/lib/identicon";
import { resolveImageUrl } from "@/lib/metadata";

/**
 * Square token artwork that fills its container. Without artwork, or when the image fails to load,
 * it shows a block pattern made from the token address.
 */
export function TokenArtwork({
  address,
  image,
  className = "",
  eager = false,
}: {
  address: string;
  image?: string | null;
  className?: string;
  eager?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState("");
  const url = resolveImageUrl(image);
  const frame = "relative block aspect-square overflow-hidden bg-raised " + className;
  if (url && url !== failedUrl) {
    return (
      <span className={frame}>
        {/* The name is always written next to the artwork, so the image itself is decorative. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt=""
          width={160}
          height={160}
          className="h-full w-full object-cover"
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      </span>
    );
  }
  const { hue, cells } = identicon(address);
  return (
    <span className={frame} aria-hidden="true">
      <svg viewBox="0 0 9 9" className="h-full w-full" shapeRendering="crispEdges">
        <rect width="9" height="9" fill={`hsl(${hue} 24% 13%)`} />
        {cells.map((c) => (
          <rect key={c.x + "-" + c.y} x={c.x + 2} y={c.y + 2} width="1" height="1" fill={`hsl(${hue} 42% 46%)`} />
        ))}
      </svg>
    </span>
  );
}
