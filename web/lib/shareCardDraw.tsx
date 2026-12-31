import React from "react";
import { ImageResponse } from "next/og";
import { withDeadline } from "./deadline.ts";
import { parseMetadata } from "./metadata.ts";
import type { TokenRow } from "./rpc.ts";
import {
  OG_HEIGHT,
  OG_WIDTH,
  SITE_CARD_CACHE,
  SITE_CARD_FRESH_MS,
  TOKEN_CARD_CACHE,
  TOKEN_CARD_FRESH_MS,
  siteShareCopy,
  tokenShareCopy,
  type SiteSharePage,
} from "./shareCard.ts";
import { shareCardArtwork } from "./shareCardArt.ts";
import { SiteShareCard, TokenShareCard } from "./shareCardView.tsx";

const DRAW_MS = 6_000;
const MAX_CARDS = 80;
const finished = new Map<string, { png: ArrayBuffer; at: number; ttl: number }>();
const drawing = new Map<string, Promise<ArrayBuffer>>();

function pngResponse(png: ArrayBuffer, cache: string): Response {
  return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": cache } });
}

async function draw(card: React.ReactElement): Promise<ArrayBuffer> {
  return withDeadline(new ImageResponse(card, { width: OG_WIDTH, height: OG_HEIGHT }).arrayBuffer(), DRAW_MS, "Share card");
}

async function cached(key: string, ttl: number, work: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
  const hit = finished.get(key);
  if (hit && hit.at + hit.ttl > Date.now()) return hit.png;
  let pending = drawing.get(key);
  if (!pending) {
    pending = work().finally(() => drawing.delete(key));
    drawing.set(key, pending);
  }
  const png = await pending;
  if (finished.size >= MAX_CARDS && !finished.has(key)) finished.delete(finished.keys().next().value as string);
  finished.set(key, { png, at: Date.now(), ttl });
  return png;
}

export async function drawSiteShareCard(page: SiteSharePage): Promise<Response> {
  const png = await cached("site:" + page, SITE_CARD_FRESH_MS, () => draw(<SiteShareCard copy={siteShareCopy(page)} />));
  return pngResponse(png, SITE_CARD_CACHE);
}

export async function drawTokenShareCard(token: TokenRow | null, address: string): Promise<Response> {
  const copy = tokenShareCopy(token, address);
  const image = token ? parseMetadata(token.metadataURI).image : "";
  const key = [
    "token",
    address.toLowerCase(),
    copy.price,
    copy.marketCap,
    copy.note,
    copy.warning,
    image,
    token?.name ?? "",
    token?.symbol ?? "",
  ].join(":");
  const png = await cached(key, TOKEN_CARD_FRESH_MS, async () => {
    const art = await shareCardArtwork(image || undefined);
    try {
      return await draw(<TokenShareCard copy={copy} art={art} address={address} />);
    } catch {
      return draw(<TokenShareCard copy={copy} art={null} address={address} />);
    }
  });
  return pngResponse(png, TOKEN_CARD_CACHE);
}

export function clearShareCardCache(): void {
  finished.clear();
  drawing.clear();
}
