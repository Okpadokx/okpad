/**
 * Buy back and burn as a creator fee choice (contracts/src/addons/CoinBurner.sol). A coin launched with its own burner
 * as fee recipient spends its creator fees on buying and burning itself. While LIVE_FACTORY is empty, the choice and
 * everything about it do not exist on the site.
 *
 * When it changes: run scripts/pin-code-hashes.mjs --write, then scripts/ci/address-guard.mjs --write.
 */
import { parseAbi, type Address } from "viem";
import { launchpadAbi } from "./abi.ts";
import { CHAINS } from "./chains.ts";
import { CURRENT_SUITE } from "./suites.ts";

const LIVE_FACTORY: string = "";

/** `next build` sets NODE_ENV to "production" in the built files, so the local address does not exist there. */
const DEVELOPMENT = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
const value = ((DEVELOPMENT && process.env.NEXT_PUBLIC_COIN_BURNER_DEV_FACTORY) || LIVE_FACTORY).trim();

export const COIN_BURNER_FACTORY = /^0x[0-9a-fA-F]{40}$/.test(value) ? (value as Address) : null;
export const COIN_BURNER_ENABLED = COIN_BURNER_FACTORY !== null;

export const coinBurnerFactoryAbi = parseAbi([
  "function burnerFor(address coin) view returns (address)",
  "function usesBurner(address coin) view returns (bool)",
  "function burn(address coin) returns (uint256 spent, uint256 burned)",
  "error NotABurnerCoin()",
  "error TooSoon()",
  "error NothingToBurn()",
  "error NoPriceHistory()",
  "error PriceTooHigh()",
  "error NothingBought()",
]);
export const coinBurnerAbi = parseAbi([
  "function pending() view returns (uint256)",
  "function totalSpent() view returns (uint256)",
  "function totalBurned() view returns (uint256)",
  "function lastBurnAt() view returns (uint64)",
]);
const creditAbi = parseAbi([
  "function creatorFees(address) view returns (uint256)",
  "function creatorFeesQuote(address, address) view returns (uint256)",
]);

type Reader = { readContract: (request: never) => Promise<unknown>; getCode?: (request: { address: Address }) => Promise<string | undefined> };
const ask = <T>(client: Reader, request: unknown) => client.readContract(request as never) as Promise<T>;

/** The coin this launch will create, asked of the launch factory, and the burner that belongs to it. */
export async function burnerForLaunch(client: Reader, launch: { creator: Address; name: string; symbol: string; salt: `0x${string}` }): Promise<Address> {
  if (!COIN_BURNER_FACTORY) throw new Error("Buying back and burning isn't available yet. Choose another place for the creator fees.");
  const coin = await ask<Address>(client, {
    address: CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "predictToken", args: [launch.creator, launch.name, launch.symbol, launch.salt],
  });
  return ask<Address>(client, { address: COIN_BURNER_FACTORY, abi: coinBurnerFactoryAbi, functionName: "burnerFor", args: [coin] });
}

export async function usesBurner(client: Reader, coin: Address): Promise<boolean> {
  if (!COIN_BURNER_FACTORY) return false;
  return ask<boolean>(client, { address: COIN_BURNER_FACTORY, abi: coinBurnerFactoryAbi, functionName: "usesBurner", args: [coin] });
}

export type BurnerState = { burner: Address; pending: bigint; spent: bigint; burned: bigint; lastBurnAt: number };

/** What the burner did and what it can spend now, or null if the coin doesn't use one. */
export async function readBurnerState(client: Reader, coin: Address, quote: Address): Promise<BurnerState | null> {
  if (!(await usesBurner(client, coin))) return null;
  const burner = await ask<Address>(client, { address: COIN_BURNER_FACTORY, abi: coinBurnerFactoryAbi, functionName: "burnerFor", args: [coin] });
  const code = await client.getCode?.({ address: burner });
  if (!code || code === "0x") {
    // Nobody has burned yet. Fees already wait for the burner in FeeRouter.
    const native = quote.toLowerCase() === CHAINS.mainnet.wokb!.toLowerCase();
    const pending = await ask<bigint>(client, {
      address: CURRENT_SUITE.feeRouter, abi: creditAbi, functionName: native ? "creatorFees" : "creatorFeesQuote", args: native ? [burner] : [burner, quote],
    });
    return { burner, pending, spent: 0n, burned: 0n, lastBurnAt: 0 };
  }
  const read = <T>(functionName: string) => ask<T>(client, { address: burner, abi: coinBurnerAbi, functionName });
  const [pending, spent, burned, last] = await Promise.all([read<bigint>("pending"), read<bigint>("totalSpent"), read<bigint>("totalBurned"), read<bigint>("lastBurnAt")]);
  return { burner, pending, spent, burned, lastBurnAt: Number(last) };
}

/** Why a burn can't run now, in the words of the page. Null for anything else that went wrong. */
export function burnRefusal(error: unknown): string | null {
  const text = error instanceof Error ? error.message + " " + String((error as { shortMessage?: string }).shortMessage ?? "") : String(error);
  if (/\bTooSoon\b/.test(text)) return "The last burn was less than 5 minutes ago. Try again shortly.";
  if (/\bNothingToBurn\b/.test(text)) return "There are no fees to burn yet.";
  if (/\bNoPriceHistory\b/.test(text)) return "This coin is too new. Burns start a few minutes after launch.";
  if (/\bPriceTooHigh\b/.test(text)) return "The price is above its recent average, so the burn waits. The fees stay in place.";
  if (/\bNothingBought\b/.test(text)) return "The pool sold no coins at this price. The fees stay in place.";
  return null;
}
