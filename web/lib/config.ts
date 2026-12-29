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
  launchpad: "0xB168b75fb978f0133A414F75a351142eF78Af874",
  feeRouter: "0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8",
  lpLocker: "0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb",
  taxRouter: "0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E",
  platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A",
  mainToken: ZERO_ADDRESS,
  testToken: "0x345a50c1178CCc90A9F484f56B153f0651C5B0D0",
  testPool: "0x3559fC86e291266E366Cc342384Fb283cb42bd31",
  testLpNftId: 99742n,
  deployBlock: 79791453n,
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
  process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS || "0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca"
).trim();
export const HOLDER_DIVIDEND_POOL_IMPLEMENTATION = "0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E";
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
 * Internal pre-launch E2E verification tokens (V13STD, V13DIV, V14STD, V14TSTD, V14TDIV, V14TTAX, V12TEST, V12DIV)
 * kept out of the public site: they are filtered from the public snapshot
 * (/api/snapshot and the home page payload), Explore, Trade, Leaderboard, profiles,
 * and search, and their /token/<address> pages, token API, market API, share cards,
 * and comments are not served.
 * They remain live on X Layer Mainnet 196 and readable directly on-chain.
 */
export const HIDDEN_EXPLORE_TOKENS: ReadonlySet<string> = new Set([
  "0x345a50c1178ccc90a9f484f56b153f0651c5b0d0", // V13STD (V1.3 pre-launch E2E proof)
  "0x76e11840be7d1afa94e8cf9a11f868402e989cab", // V13DIV (V1.3 pre-launch atomic dividend E2E proof)
  "0x43d04e777669482c51401bf3305a585f4839e4a0", // V14STD (V1.4 pre-launch smoke test)
  "0xfaed1318beda95c48cb07b64d9c3bb84dec51777", // V14TSTD (V1.4 live E2E standard OKB launch)
  "0xc79b8adb41873935cf4bd37edef933c6e32b437e", // V14TDIV (V1.4 live E2E holder-dividend launch)
  "0x3e548e0dad82fb54a339095b9bc0600cbba0a550", // V14TTAX (V1.4 live E2E 2% taxed launch)
  "0xe18e7d6b3f0b981dc5640f6171a7f51915199320", // V12TEST (V1.2 pre-launch E2E proof)
  "0x3cb07ddfd7356b0bd32341f3d44b5a3a43ef54c8", // V12DIV (V1.2 pre-launch dividend E2E proof)
]);

/**
 * Public view of a launch snapshot: internal pre-launch verification tokens are removed
 * from `tokens`, so /api/snapshot and the server-rendered home page never carry them.
 * Protocol-level fields (fee router totals, pending buyback, launch fee) are on-chain
 * aggregates and are returned unchanged.
 */
export function publicLaunchSnapshot<T extends { tokens: readonly { address: string }[] }>(snapshot: T): T {
  const tokens = visibleExploreTokens(snapshot.tokens);
  return tokens.length === snapshot.tokens.length ? snapshot : ({ ...snapshot, tokens } as T);
}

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

/**
 * Fee-collection token list: the tokens already loaded in the browser plus the launchpad's
 * full on-chain list (which still includes internal verification tokens).
 *
 * The chain read can come back incomplete without throwing: readLaunchpadState returns an
 * empty list when the contracts look unconfigured, and skips token rows whose reads fail.
 * Merging instead of replacing means an incomplete chain read can never drop a token the
 * page already knows about, so normal creators keep collecting exactly as before. Rows are
 * matched case-insensitively; the loaded row is kept when both lists contain a token.
 */
export function mergeCollectTokens<T extends { address: string }>(loaded: readonly T[], fromChain: readonly T[]): T[] {
  const merged = new Map<string, T>();
  for (const token of loaded) merged.set(token.address.toLowerCase(), token);
  for (const token of fromChain) {
    const key = token.address.toLowerCase();
    if (!merged.has(key)) merged.set(key, token);
  }
  return [...merged.values()];
}

/**
 * True when account launched the token or is its creator-fee recipient. Address comparison is
 * case-insensitive so checksum differences between the wallet and chain reads do not matter.
 */
export function ownsFeeToken(
  token: { creator: string; feeRecipient: string },
  account: string | null | undefined,
): boolean {
  if (!account) return false;
  const who = account.toLowerCase();
  return token.creator.toLowerCase() === who || token.feeRecipient.toLowerCase() === who;
}
