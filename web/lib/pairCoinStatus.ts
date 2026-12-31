/** Which OKPad coins can be picked as a pair right now, asked of the launch contract itself. */
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { quoteConfigAbi } from "./abi.ts";
import type { ChainKey } from "./chains.ts";
import { isHiddenExploreToken, isImpersonationToken } from "./config.ts";
import { QUOTE_ASSETS, type QuoteAsset } from "./quotes.ts";
import { getPublicClient, multicall } from "./rpc.ts";
import { CURRENT_SUITE, takesPairCoins } from "./suites.ts";

export type QuoteConfigRow = readonly [allowed: boolean, decimals: number, preset0: bigint, preset1: bigint, preset2: bigint];

/** True when the launch contract takes this coin with exactly the start sizes this page shows. */
export function quoteConfigMatches(asset: QuoteAsset, row: QuoteConfigRow): boolean {
  return row[0] && Number(row[1]) === asset.decimals && asset.presets.length === 3 && asset.presets.every((preset, i) => preset.amount === row[2 + i]);
}

/** Coins the site itself would never list. */
const listable = (asset: QuoteAsset) => !isHiddenExploreToken(asset.address) && !isImpersonationToken({ address: asset.address, name: asset.name, symbol: asset.symbol });

async function hiddenByOwner(): Promise<Set<string>> {
  const res = await fetch("/api/moderation", { cache: "no-store", signal: AbortSignal.timeout(6_000) });
  if (!res.ok) throw new Error("hidden list unavailable");
  const body = (await res.json()) as { hidden?: unknown };
  if (!Array.isArray(body.hidden)) throw new Error("hidden list unavailable");
  return new Set(body.hidden.map((row) => String(row).toLowerCase()));
}

/**
 * Ids of the pair coins that can be launched against now. Anything that can't be checked is left out, because
 * offering a pair that then fails, or one that was hidden, is worse than not offering it for a moment.
 */
export async function readUsablePairCoins(chainKey: ChainKey, readHidden: () => Promise<Set<string>> = hiddenByOwner): Promise<Set<string>> {
  const coins = QUOTE_ASSETS.filter((asset) => asset.kind === "coin" && listable(asset));
  if (coins.length === 0 || !takesPairCoins(CURRENT_SUITE)) return new Set();
  const [rows, hidden] = await Promise.all([
    multicall(
      getPublicClient(chainKey),
      coins.map((asset) => ({ target: CURRENT_SUITE.factory, callData: encodeFunctionData({ abi: quoteConfigAbi, functionName: "quoteConfig", args: [asset.address] }) })),
    ),
    readHidden().catch(() => null),
  ]);
  if (hidden === null) return new Set();
  return new Set(
    coins
      .filter((asset, i) => {
        const row = rows[i];
        if (hidden.has(asset.address.toLowerCase()) || !row?.success || row.returnData === "0x") return false;
        try {
          return quoteConfigMatches(asset, decodeFunctionResult({ abi: quoteConfigAbi, functionName: "quoteConfig", data: row.returnData }));
        } catch {
          return false;
        }
      })
      .map((asset) => asset.id),
  );
}

export function pairCoinUnavailable(symbol: string): string {
  return `${symbol} can't be picked as a pair right now. Choose another pair. Coins that already use it keep trading.`;
}
