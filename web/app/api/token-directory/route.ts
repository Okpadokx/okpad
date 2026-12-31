import { after, NextRequest, NextResponse } from "next/server";
import { cachedImageContentHash } from "@/lib/imageHash";
import { sharedImageContentHash } from "@/lib/imageHashShared";
import { isHiddenExploreToken } from "@/lib/config";
import { findCopycatMatches, type CopycatTarget } from "@/lib/copycat";
import { extractClientIp, SlidingWindowIpRateLimiter } from "@/lib/rpcGuard";
import type { SnapshotToken } from "@/lib/snapshotCodec";
import { parseMetadata } from "@/lib/metadata";
import { readCachedLaunchSnapshotFull } from "@/lib/snapshotCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const HASH_CONCURRENCY = 4;
const MAX_HASHES_PER_REQUEST = 12;

async function hashImages(images: string[]): Promise<void> {
  const queue = images.slice(0, MAX_HASHES_PER_REQUEST);
  await Promise.all(
    Array.from({ length: Math.min(HASH_CONCURRENCY, queue.length) }, async () => {
      for (let img = queue.shift(); img; img = queue.shift()) await sharedImageContentHash(img);
    }),
  );
}

/** At most one round of image downloads per instance in this time, whatever the traffic is. */
const HASH_GAP_MS = 10_000;
let nextHashAt = 0;

/** With more launches than this the whole list is too large to send, so only the oldest and newest are. */
const MAX_ROWS = 1_000;
const MAX_MATCHES = 30;
const limiter = new SlidingWindowIpRateLimiter(120, 60_000, 5_000);

/** Tokens the given one could be a copy of, plus itself. Test tokens are always there for their launch time. */
function relatedTokens(tokens: SnapshotToken[], targets: CopycatTarget[], params: URLSearchParams): Set<string> | null {
  const own = params.get("address")?.toLowerCase();
  const text = (name: string) => (params.get(name) ?? "").slice(0, 300);
  if (!own && !text("name") && !text("symbol") && !text("image")) return null;
  const self = own ? targets.find((t) => t.address?.toLowerCase() === own) : undefined;
  const candidate = own
    ? { address: own, name: self?.name ?? "", symbol: self?.symbol ?? "", image: self?.image, imageHash: self?.imageHash }
    : { name: text("name"), symbol: text("symbol"), image: text("image"), imageHash: text("imageHash") };
  const matches = findCopycatMatches(candidate, targets).slice(0, MAX_MATCHES);
  const wanted = new Set(matches.map((m) => m.targetAddress?.toLowerCase() ?? ""));
  if (own) wanted.add(own);
  return new Set(tokens.map((t) => t.address.toLowerCase()).filter((a) => wanted.has(a) || isHiddenExploreToken(a)));
}

/**
 * Names, tickers, artwork references and content hashes of OKPad launches, including hidden test tokens,
 * used only to warn about copycat launches. Returns no market data. With ?address= or ?name=&symbol=&image=
 * the comparison runs here against every launch and only the matching ones are sent.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const chain = params.get("chain") || "mainnet";
  if (chain !== "mainnet" && chain !== "testnet") {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }
  if (!limiter.allow(extractClientIp(request.headers)).allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "30" } });
  }
  try {
    const snapshot = await readCachedLaunchSnapshotFull(chain);
    const items = snapshot.tokens;
    // Names, tickers and image links go out at once. Artwork that has no hash yet is downloaded after the
    // response, so a slow image host can never hold up the copycat check.
    const images = items.map((t) => parseMetadata(t.metadataURI).image);
    const hashes = images.map((img) => cachedImageContentHash(img));
    if (Date.now() >= nextHashAt) {
      const missing = [...new Set(images.filter((img, i) => img && hashes[i] === undefined))];
      if (missing.length > 0) {
        nextHashAt = Date.now() + HASH_GAP_MS;
        after(() => hashImages(missing));
      }
    }
    const targets = items.map((t, i): CopycatTarget => ({
      kind: "okpad-token",
      name: t.name,
      symbol: t.symbol,
      address: t.address,
      image: images[i],
      imageHash: hashes[i] ?? undefined,
      launchIndex: i,
      createdAt: t.createdAt,
      factory: t.factory,
    }));
    const wanted = relatedTokens(items, targets, params);
    const half = MAX_ROWS / 2;
    const include = (t: SnapshotToken, i: number) =>
      wanted ? wanted.has(t.address.toLowerCase()) : items.length <= MAX_ROWS || i < half || i >= items.length - half;
    return NextResponse.json(
      {
        tokens: items.flatMap((t, i) =>
          include(t, i)
            ? [
                {
                  address: t.address,
                  name: t.name,
                  symbol: t.symbol,
                  metadataURI: images[i] ? JSON.stringify({ image: images[i] }) : "",
                  imageHash: hashes[i] ?? undefined,
                  // Launch order, so only later copies are flagged. The position only breaks ties within one factory.
                  launchIndex: i,
                  createdAt: t.createdAt,
                  factory: t.factory,
                  brandWarning: t.brandWarning,
                },
              ]
            : [],
        ),
        total: items.length,
      },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
    );
  } catch {
    return NextResponse.json({ error: "Directory unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
