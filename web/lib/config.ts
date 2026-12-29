import type { ChainKey } from "./chains";

export const APP_NAME = "OKPad";
export const APP_DOMAIN = "okpad.family";
export const APP_X_HANDLE = "@okpadfamily";
export const APP_SITE_URL = "https://okpad.family";
export const APP_X_URL = "https://x.com/okpadfamily";
export const APP_GITHUB_URL = "https://github.com/Okpadokx/okpad";
export const PRIVY_APP_ID = (process.env.NEXT_PUBLIC_PRIVY_APP_ID === "disabled" ? "" : (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "cmy6itjv901vk0hl9yeyuzvdx")).trim();

export const POOL_FEE = 10_000;
export const CREATOR_BPS = 7000;
export const TREASURY_BPS = 1000;
export const BUYBACK_BPS = 2000;
export const BPS_DENOMINATOR = 10_000;
export const LAUNCH_FEE_OKB = "0.01";
export const DEFAULT_MC_PRESET = 0;
export const MC_PRESETS = [
  { id: 0, label: "32 OKB", okb: 32, note: "Default" },
  { id: 1, label: "100 OKB", okb: 100, note: "Higher" },
  { id: 2, label: "200 OKB", okb: 200, note: "Higher" },
] as const;

export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

/** Verified X Layer Mainnet 196 deployment. Env vars override these defaults. */
export const MAINNET_DEPLOYMENT = {
  chainId: 196,
  launchpad: "0x6312F9f362d13fc18b1CD38ADECf451175b55b74",
  feeRouter: "0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87",
  lpLocker: "0xA4863CAFbD7B000920481DE217A37bF024D1AD30",
  taxRouter: "0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed",
  platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A",
  mainToken: ZERO_ADDRESS,
  testToken: "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F",
  testPool: "0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596",
  testLpNftId: 97322n,
  deployBlock: 79646597n,
} as const;

function envAddress(value: string | undefined, fallback: string): `0x${string}` {
  const next = (value || "").trim();
  return (next || fallback) as `0x${string}`;
}

export const LAUNCHPAD_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS, MAINNET_DEPLOYMENT.launchpad);
export const FEE_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.feeRouter);
export const LP_LOCKER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS, MAINNET_DEPLOYMENT.lpLocker);
export const TAX_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.taxRouter);
export const PLATFORM_TREASURY_ADDRESS = envAddress(
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY_ADDRESS,
  MAINNET_DEPLOYMENT.platformTreasury,
);
export const MAIN_TOKEN_ADDRESS = envAddress(process.env.NEXT_PUBLIC_MAIN_TOKEN_ADDRESS, MAINNET_DEPLOYMENT.mainToken);
export const HOLDER_DIVIDEND_FACTORY_ADDRESS = (
  process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS || "0x55E83fdbEc49Ed22a901C843b3c66f888568F91b"
).trim();
export const HOLDER_DIVIDEND_POOL_IMPLEMENTATION = "0x0d640057570704Df3258E54C72049e12C2CACe59";
export const TEST_TOKEN_ADDRESS = MAINNET_DEPLOYMENT.testToken;
export const TEST_POOL_ADDRESS = MAINNET_DEPLOYMENT.testPool;
export const TEST_LP_NFT_ID = MAINNET_DEPLOYMENT.testLpNftId;

export const DEPLOY_BLOCK = process.env.NEXT_PUBLIC_DEPLOY_BLOCK
  ? BigInt(process.env.NEXT_PUBLIC_DEPLOY_BLOCK)
  : MAINNET_DEPLOYMENT.deployBlock;

export function contractsReady(chainKey: ChainKey = "mainnet"): boolean {
  if (chainKey !== "mainnet") return false;
  return Boolean(LAUNCHPAD_ADDRESS && FEE_ROUTER_ADDRESS);
}

export function mainTokenUnset(address: string | null | undefined = MAIN_TOKEN_ADDRESS): boolean {
  return !address || address.toLowerCase() === ZERO_ADDRESS;
}

export function holderDividendFactoryReady(): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(HOLDER_DIVIDEND_FACTORY_ADDRESS);
}

/**
 * Internal pre-launch E2E verification tokens (V11TEST, V11DIV) excluded from
 * the default Explore and Leaderboard feeds to keep the launchpad clean.
 * Both remain live on X Layer Mainnet 196 and directly accessible via /token/<address>.
 * See docs/V1_1_MAINNET_VERIFICATION.md for full transaction proofs.
 */
export const HIDDEN_EXPLORE_TOKENS: ReadonlySet<string> = new Set([
  "0x744fa9a12b62393af0557af5cc71821b78cd066a", // V11TEST (pre-launch E2E proof)
  "0x10393de19f9964a47c320ec6a208574e43611603", // V11DIV (pre-launch dividend E2E proof)
]);

/** True when a token address is one of the internal pre-launch verification tokens (case-insensitive). */
export function isHiddenExploreToken(address: string | null | undefined): boolean {
  return typeof address === "string" && HIDDEN_EXPLORE_TOKENS.has(address.trim().toLowerCase());
}

/** Returns the tokens shown in the default public feeds (Explore, Trade picker, Leaderboard). */
export function visibleExploreTokens<T extends { address: string }>(tokens: readonly T[]): T[] {
  return tokens.filter((token) => !isHiddenExploreToken(token.address));
}

/** Returns the tape rows (trades) that belong to tokens shown in the public feeds. */
export function visibleExploreTape<T extends { token: string }>(tape: readonly T[]): T[] {
  return tape.filter((item) => !isHiddenExploreToken(item.token));
}

/**
 * Picks the token the Trade tab shows: the selected token when it is publicly listed,
 * otherwise the first publicly listed token. Hidden verification tokens are never
 * selected by default. Returns null when no public token exists.
 */
export function defaultPublicTradeToken<T extends { address: string }>(
  tokens: readonly T[],
  selected: string | null | undefined,
): T | null {
  const visible = visibleExploreTokens(tokens);
  if (selected) {
    const match = visible.find((token) => token.address.toLowerCase() === selected.trim().toLowerCase());
    if (match) return match;
  }
  return visible[0] ?? null;
}

/**
 * Pending buyback OKB attributable to publicly listed tokens.
 *
 * The on-chain `pendingBuybackOKB` includes the buyback share of fees from the hidden
 * pre-launch verification tokens. Every buyback spends the whole pending balance, so
 * while no publicly listed token exists, whatever is pending came only from hidden
 * tokens and the public figure is exactly 0. Once a public token exists, the on-chain
 * balance is returned unchanged rather than guessing how it splits.
 */
export function publicPendingBuybackOkb(
  pendingBuybackOKB: bigint | null | undefined,
  tokens: readonly { address: string }[],
): bigint {
  if (visibleExploreTokens(tokens).length === 0) return 0n;
  return pendingBuybackOKB ?? 0n;
}
