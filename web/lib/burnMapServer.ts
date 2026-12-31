import { createHash } from "node:crypto";
import type { Address } from "viem";
import {
  burnMapAbi,
  MAP_TILES,
  type MapCapture,
  type MapCoin,
  type MapPayload,
  type TileRow,
} from "./burnMap.ts";
import { BURN_MAP_ADDRESS, BURN_MAP_COMMAND_ADDRESS, BURN_MAP_ENABLED, BURN_MAP_EXAMPLE } from "./burnMapConfig.ts";
import { isHiddenFromPublicLists } from "./config";
import { withDeadline } from "./deadline";
import { readHiddenTokensShared } from "./hiddenListCache";
import { parseMetadata, resolveImageUrl } from "./metadata";
import { getPublicClient } from "./rpc";
import { findToken, readCachedLaunchSnapshotFull } from "./snapshotCache";
import type { SnapshotToken } from "./snapshotCodec";

/** One read of X Layer serves everybody for this long. */
const FRESH_MS = 5_000;
/** When X Layer cannot be read, the last good map is shown for up to this long, with its age. */
const LAST_GOOD_MS = 15 * 60_000;
const FIRST_READ_MS = 9_000;
const REFRESH_READ_MS = 2_500;
const RETRY_MS = 3_000;
/** The public nodes answer at most this many blocks per log request. */
const LOG_BLOCKS = 100n;
const LAST_OF_RANGE = 99n;
const LOG_WINDOW = 399n;
const FEED_LENGTH = 20;
/** Coins launched after the token list was read, looked up one by one. */
const MAX_SINGLE_LOOKUPS = 6;
const ZERO = /^0x0{40}$/i;
const NOBODY = "0x" + "0".repeat(40);

type RawTile = { coin: string; by: string; takenAt: bigint; paid: bigint };
type RawStats = { captures: number; okbSpent: bigint; burned: bigint };
export type RawCapture = { tile: number; coin: string; previousCoin: string; by: string; at: number; okb: bigint; burned?: bigint; tx?: string; order: number };

/** What the map may show of a coin, or null when it has to stay neutral. */
export type CoinInfo = { name: string; symbol: string; image: string; warning?: string } | null;

export type MapState = { payload: MapPayload; /** Picture address by coin index, as the creator stored it. */ pictures: string[] };

let cached: MapState | null = null;
let freshUntil = 0;
let retryAt = 0;
let reading: Promise<MapState> | null = null;

export async function getBurnMap(): Promise<MapState> {
  if (!BURN_MAP_ENABLED) throw new Error("The map is not live");
  const now = Date.now();
  if (cached && freshUntil > now) return cached;
  const lastGood = cached && now - cached.payload.readAt < LAST_GOOD_MS ? cached : null;
  if (retryAt > now && !reading) {
    if (lastGood) return lastGood;
    throw new Error("The map could not be read");
  }
  reading ??= read()
    .then((state) => {
      cached = state;
      freshUntil = Date.now() + FRESH_MS;
      return state;
    })
    .catch((error: unknown) => {
      retryAt = Date.now() + RETRY_MS;
      throw error;
    })
    .finally(() => {
      reading = null;
    });
  try {
    return await withDeadline(reading, lastGood ? REFRESH_READ_MS : FIRST_READ_MS, "Map");
  } catch (error) {
    if (lastGood) return lastGood;
    throw error;
  }
}

async function read(): Promise<MapState> {
  if (BURN_MAP_EXAMPLE) return (await import("./burnMapExample.ts")).exampleMap();
  const address = BURN_MAP_ADDRESS!;
  const client = getPublicClient("mainnet");
  const [tiles, block] = await Promise.all([
    client.readContract({ address, abi: burnMapAbi, functionName: "tiles", args: [0, MAP_TILES] }) as Promise<readonly RawTile[]>,
    client.getBlock(),
  ]);
  if (tiles.length !== MAP_TILES) throw new Error("The map came back incomplete");
  const captures = await readCaptures(address, block.number, Number(block.timestamp), tiles);
  const coins = [...new Set([...tiles.map((t) => t.coin), ...captures.flatMap((c) => [c.coin, c.previousCoin])].map((a) => a.toLowerCase()))].filter((a) => !ZERO.test(a));
  const [rows, info] = await Promise.all([
    coins.length ? (client.readContract({ address, abi: burnMapAbi, functionName: "statsOfMany", args: [coins as Address[]] }) as Promise<readonly RawStats[]>) : Promise.resolve([]),
    readCoins(coins),
  ]);
  return buildMap({ now: Number(block.timestamp), readAt: Date.now(), tiles, captures, stats: new Map(coins.map((coin, i) => [coin, rows[i]!])), info, command: BURN_MAP_COMMAND_ADDRESS });
}

/** Names and pictures, minus everything the site hides. Throws when the hidden list can't be read, so nothing hidden slips out. */
export async function readCoins(coins: readonly string[]): Promise<Map<string, CoinInfo>> {
  if (coins.length === 0) return new Map();
  const [full, hidden] = await Promise.all([readCachedLaunchSnapshotFull("mainnet"), readHiddenTokensShared()]);
  const rows = new Map(full.tokens.map((token) => [token.address.toLowerCase(), token]));
  const missing = coins.filter((coin) => !rows.has(coin) && !hidden.has(coin)).slice(0, MAX_SINGLE_LOOKUPS);
  await Promise.all(
    missing.map(async (coin) => {
      const found = await findToken("mainnet", coin).catch(() => null);
      if (found?.snapshot.token) rows.set(coin, found.snapshot.token);
    }),
  );
  return new Map(coins.map((coin) => [coin, coinInfo(rows.get(coin), hidden)]));
}

/** A coin the site hides, takes for a fake of OKPad or cannot name yet stays neutral on the map. */
export function coinInfo(token: Pick<SnapshotToken, "address" | "name" | "symbol" | "metadataURI" | "brandWarning"> | undefined, hidden: ReadonlySet<string>): CoinInfo {
  if (!token || hidden.has(token.address.toLowerCase()) || isHiddenFromPublicLists(token)) return null;
  return { name: token.name, symbol: token.symbol, image: parseMetadata(token.metadataURI).image, warning: token.brandWarning?.detail };
}

/** The picture as the page loads it. Drawings written into the data itself exist only in the example. */
export function pictureOf(image: string): string {
  return resolveImageUrl(image) || (BURN_MAP_EXAMPLE && image.startsWith("data:image/svg+xml") ? image : "");
}

export function buildMap(input: {
  now: number;
  readAt: number;
  tiles: readonly RawTile[];
  captures: readonly RawCapture[];
  stats: ReadonlyMap<string, RawStats>;
  info: ReadonlyMap<string, CoinInfo>;
  /** The war chest contract: captures by it carried a commander's signature. */
  command?: string | null;
}): MapState {
  const coins: MapCoin[] = [];
  const pictures: string[] = [];
  const index = new Map<string, number>();
  let neutral = -1;
  const place = (raw: string): number => {
    const address = raw.toLowerCase();
    if (ZERO.test(address)) return -1;
    const known = index.get(address);
    if (known !== undefined) return known;
    const info = input.info.get(address) ?? null;
    // All hidden coins share one neutral entry. Nothing about them, not even the address, goes to the browser.
    if (!info && neutral >= 0) {
      index.set(address, neutral);
      return neutral;
    }
    const stats = info ? input.stats.get(address) : undefined;
    const at = coins.push({
      address: info ? address : null,
      name: info?.name ?? "",
      symbol: info?.symbol ?? "",
      image: info ? pictureOf(info.image) : "",
      ...(info?.warning ? { warning: info.warning } : {}),
      tiles: 0,
      captures: Number(stats?.captures ?? 0),
      okbSpent: (stats?.okbSpent ?? 0n).toString(),
      burned: (stats?.burned ?? 0n).toString(),
    }) - 1;
    pictures.push(info?.image ?? "");
    if (!info) neutral = at;
    index.set(address, at);
    return at;
  };
  const tiles = input.tiles.map((tile): TileRow => {
    const coin = tile.takenAt === 0n ? -1 : place(tile.coin);
    if (coin >= 0) coins[coin]!.tiles += 1;
    return coin < 0 ? [-1, "", 0, "0"] : [coin, tile.by, Number(tile.takenAt), tile.paid.toString()];
  });
  const feed = [...input.captures]
    .sort((a, b) => b.at - a.at || b.order - a.order)
    .slice(0, FEED_LENGTH)
    .map((c): MapCapture => ({
      id: `${c.tile}-${c.at}-${c.by.slice(2, 8)}`,
      tile: c.tile,
      coin: place(c.coin),
      previous: place(c.previousCoin),
      by: c.by,
      at: c.at,
      okb: c.okb.toString(),
      ...(c.burned !== undefined ? { burned: c.burned.toString() } : {}),
      ...(c.tx ? { tx: c.tx } : {}),
      ...(input.command && c.by.toLowerCase() === input.command.toLowerCase() ? { signed: true as const } : {}),
    }));
  const version = createHash("sha256").update(JSON.stringify([coins, tiles, feed])).digest("hex").slice(0, 16);
  return { payload: { version, now: input.now, readAt: input.readAt, ...(BURN_MAP_EXAMPLE ? { example: true as const } : {}), coins, tiles, feed }, pictures };
}

type Seen = { upTo: bigint; rows: (Omit<RawCapture, "at"> & { block: bigint; at?: number })[] };
let seen: Seen | null = null;

/**
 * Captures newest last. Events are read from where the last read stopped, and the tiles fill in everything
 * older, because public nodes only search a few hundred blocks back.
 */
async function readCaptures(address: Address, latest: bigint, now: number, tiles: readonly RawTile[]): Promise<RawCapture[]> {
  // Plain statements on purpose: the file tracer in `next build` works out constant BigInt sums inside a
  // conditional expression itself, gets the types wrong and stops the build.
  let from = 0n;
  if (latest > LOG_WINDOW) from = latest - LOG_WINDOW;
  if (seen && seen.upTo >= from) from = seen.upTo + 1n;
  const ranges: { from: bigint; to: bigint }[] = [];
  for (let at = from; at <= latest; at += LOG_BLOCKS) {
    let to = at + LAST_OF_RANGE;
    if (to > latest) to = latest;
    ranges.push({ from: at, to });
  }
  const client = getPublicClient("mainnet");
  try {
    const event = burnMapAbi.find((row) => row.type === "event")!;
    const logs = (await Promise.all(ranges.map((range) => client.getLogs({ address, event, strict: true, fromBlock: range.from, toBlock: range.to })))).flat();
    const rows = logs.map((log) => ({
      tile: Number(log.args.tile),
      coin: log.args.coin,
      previousCoin: log.args.previousCoin,
      by: log.args.by,
      okb: log.args.okbSpent,
      burned: log.args.burned,
      tx: log.transactionHash,
      block: log.blockNumber,
      order: log.logIndex,
    }));
    seen = { upTo: latest, rows: [...(seen?.rows ?? []), ...rows].slice(-FEED_LENGTH * 2) };
  } catch {
    // The tiles below still show who took what. The next read starts from the same block.
  }
  const events = (seen?.rows ?? []).slice(-FEED_LENGTH);
  // The newest capture of a tile carries its time on the tile itself. Only older ones need their block.
  const times = new Map<bigint, number>();
  for (const row of events) if (row.at !== undefined) times.set(row.block, row.at);
  for (const row of [...events].reverse()) {
    const tile = tiles[row.tile];
    if (!times.has(row.block) && tile && tile.coin === row.coin && tile.by === row.by && tile.paid === row.okb) times.set(row.block, Number(tile.takenAt));
  }
  const unknown = [...new Set(events.map((row) => row.block))].filter((block) => !times.has(block)).slice(-8);
  await Promise.all(
    unknown.map(async (blockNumber) => {
      const block = await client.getBlock({ blockNumber }).catch(() => null);
      if (block) times.set(blockNumber, Number(block.timestamp));
    }),
  );
  const named = events.map((row) => {
    row.at ??= times.get(row.block);
    const { block, ...rest } = row;
    return { ...rest, at: row.at ?? Math.max(0, now - Number(latest - block)) };
  });
  return withTiles(named, tiles);
}

/** Adds the tiles' own last capture where no event tells about it. */
export function withTiles(events: readonly RawCapture[], tiles: readonly RawTile[]): RawCapture[] {
  const told = new Set(events.map((row) => `${row.tile}:${row.at}`));
  const rest = tiles.flatMap((tile, id): RawCapture[] =>
    tile.takenAt === 0n || told.has(`${id}:${Number(tile.takenAt)}`)
      ? []
      : [{ tile: id, coin: tile.coin, previousCoin: NOBODY, by: tile.by, at: Number(tile.takenAt), okb: tile.paid, order: 0 }],
  );
  return [...events, ...rest.sort((a, b) => b.at - a.at).slice(0, FEED_LENGTH)];
}
