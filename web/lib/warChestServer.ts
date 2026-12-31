import { decodeFunctionResult, encodeFunctionData, type Address } from "viem";
import { BURN_MAP_COMMAND_ADDRESS, BURN_MAP_EXAMPLE } from "./burnMapConfig.ts";
import { pictureOf, readCoins, type CoinInfo } from "./burnMapServer.ts";
import { withDeadline } from "./deadline";
import { getPublicClient, multicall } from "./rpc";
import { SlidingWindowIpRateLimiter } from "./rpcGuard";
import { warChestAbi, type ChestRow } from "./warChest.ts";
import { type ChestInfo, type ChestList } from "./chestOrder.ts";

export const CHESTS_PER_PAGE = 10;
const FRESH_MS = 8_000;
const LAST_GOOD_MS = 15 * 60_000;
const READ_MS = 9_000;
/**
 * Opening a chest is free, so a list can be filled with empty ones. The oldest and the newest are read, which
 * means nobody can push a chest out of the list from one side. Every chest can still be opened by its number.
 */
export const OLDEST = 1_000;
export const NEWEST = 1_000;
const PAGE_IDS = 500n;
const MAX_LISTS = 50;
const ZERO = /^0x0{40}$/i;
/** Reads of one chest or one coin's list a minute, for all visitors of this server together. */
const budget = new SlidingWindowIpRateLimiter(900, 60_000, 1);

type Row = ChestRow & { id: number };
type Read = { rows: Row[]; total: number; info: ReadonlyMap<string, CoinInfo>; at: number };
const lists = new Map<string, { last: Read | null; running: Promise<Read> | null }>();

/** Positions 0 to total - 1 that are read: all of them, or the two ends. */
export function readRanges(total: number): [number, number][] {
  return total <= OLDEST + NEWEST ? [[0, total]] : [[0, OLDEST], [total - NEWEST, total]];
}

export function sortChests<T extends { id: number; balance: bigint }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.balance === b.balance ? a.id - b.id : a.balance > b.balance ? -1 : 1));
}

async function readRows(ids: readonly number[]): Promise<Row[]> {
  const target = BURN_MAP_COMMAND_ADDRESS!;
  const answers = await multicall(getPublicClient("mainnet"), ids.map((id) => ({ target, callData: encodeFunctionData({ abi: warChestAbi, functionName: "chest", args: [BigInt(id)] }) })));
  return answers.map((answer, i) => {
    // A list with holes would look complete, so one missing answer fails the read.
    if (!answer.success) throw new Error("War chests could not be read");
    return { ...(decodeFunctionResult({ abi: warChestAbi, functionName: "chest", data: answer.returnData }) as ChestRow), id: ids[i]! };
  });
}

async function readList(coin: string | null): Promise<Read> {
  if (BURN_MAP_EXAMPLE) {
    const { rows, info } = (await import("./burnMapExample.ts")).exampleChests();
    const mine = rows.filter((row) => !coin || row.coin === coin);
    return { rows: mine, total: mine.length, info, at: Date.now() };
  }
  const client = getPublicClient("mainnet");
  const address = BURN_MAP_COMMAND_ADDRESS!;
  const total = Number(await client.readContract(coin ? { address, abi: warChestAbi, functionName: "chestCountOf", args: [coin as Address] } : { address, abi: warChestAbi, functionName: "chestCount" }));
  const ids: number[] = [];
  for (const [from, to] of readRanges(total)) {
    if (!coin) for (let at = from; at < to; at += 1) ids.push(at + 1);
    else for (let at = BigInt(from); at < BigInt(to); at += PAGE_IDS) {
      const left = BigInt(to) - at;
      const page = await client.readContract({ address, abi: warChestAbi, functionName: "chestPage", args: [coin as Address, at, left < PAGE_IDS ? left : PAGE_IDS] });
      ids.push(...page.map(Number));
    }
  }
  const rows = await readRows(ids);
  const info = await readCoins([...new Set(rows.map((row) => row.coin.toLowerCase()))]);
  return { rows, total, info, at: Date.now() };
}

async function getList(coin: string | null): Promise<Read> {
  const key = coin ?? "";
  const entry = lists.get(key) ?? { last: null, running: null };
  lists.delete(key);
  lists.set(key, entry);
  if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value!);
  if (entry.last && Date.now() - entry.last.at < FRESH_MS) return entry.last;
  const lastGood = entry.last && Date.now() - entry.last.at < LAST_GOOD_MS ? entry.last : null;
  if (!entry.running && !budget.allow("all").allowed) {
    if (lastGood) return lastGood;
    throw new Error("Busy");
  }
  entry.running ??= readList(coin)
    .then((read) => (entry.last = read))
    .finally(() => (entry.running = null));
  try {
    return await withDeadline(entry.running, lastGood ? 2_500 : READ_MS, "War chests");
  } catch (error) {
    if (lastGood) return lastGood;
    throw error;
  }
}

function toInfo(row: Row, info: CoinInfo | undefined): ChestInfo {
  return {
    id: row.id,
    coin: info ? { address: row.coin.toLowerCase(), name: info.name, symbol: info.symbol, image: pictureOf(info.image), ...(info.warning ? { warning: info.warning } : {}) } : { address: null, name: "", symbol: "", image: "" },
    opener: row.opener,
    balance: row.balance.toString(),
    maxPerTile: row.maxPerTile.toString(),
    nonce: Number(row.nonce),
    keyHash: row.keyHash,
  };
}

/** Chests of one coin, of one opener, or all, a page at a time. An opener also sees chests of coins the site does not list. */
export async function getChests(ask: { coin?: string | null; opener?: string | null; page?: number }): Promise<ChestList> {
  const read = await getList(ask.coin?.toLowerCase() ?? null);
  const opener = ask.opener?.toLowerCase();
  const rows = sortChests(read.rows.filter((row) => (opener ? row.opener.toLowerCase() === opener : read.info.get(row.coin.toLowerCase()))));
  const pages = Math.max(1, Math.ceil(rows.length / CHESTS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, ask.page ?? 1));
  return {
    chests: rows.slice((page - 1) * CHESTS_PER_PAGE, page * CHESTS_PER_PAGE).map((row) => toInfo(row, read.info.get(row.coin.toLowerCase()) ?? undefined)),
    total: rows.length, page, pages, partial: read.total > read.rows.length, readAt: read.at,
    ...(BURN_MAP_EXAMPLE ? { example: true as const } : {}),
  };
}

/** One chest by its number, or null when it was never opened. */
export async function getChest(id: number): Promise<ChestInfo | null> {
  if (BURN_MAP_EXAMPLE) {
    const { rows, info } = (await import("./burnMapExample.ts")).exampleChests();
    const row = rows.find((one) => one.id === id);
    return row ? toInfo(row, info.get(row.coin) ?? undefined) : null;
  }
  if (!budget.allow("all").allowed) throw new Error("Busy");
  const [row] = await withDeadline(readRows([id]), READ_MS, "War chest");
  if (!row || ZERO.test(row.opener)) return null;
  const coin = row.coin.toLowerCase();
  return toInfo(row, (await readCoins([coin])).get(coin) ?? undefined);
}
