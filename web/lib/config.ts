import type { ChainKey } from "./chains";
import { isImpersonationToken, setOfficialToken, type ImpersonationCandidate } from "./impersonation.ts";

export { isImpersonationToken, KNOWN_IMPERSONATION_TOKENS } from "./impersonation.ts";

export const APP_NAME = "OKPad";
export const APP_DOMAIN = "okpad.family";
export const APP_X_HANDLE = "@okpadfamily";
export const APP_SITE_URL = "https://okpad.family";
export const APP_X_URL = "https://x.com/okpadfamily";
export const APP_GITHUB_URL = "https://github.com/Okpadokx/okpad";
export const PRIVY_APP_ID = (process.env.NEXT_PUBLIC_PRIVY_APP_ID === "disabled" ? "" : (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "cmy6itjv901vk0hl9yeyuzvdx")).trim();

/** The /build page, the links to it and its launch form links. Off unless a build turns it on. */
export const BUILD_PAGE_ENABLED = process.env.NEXT_PUBLIC_BUILD_PAGE !== "off";

/** Mine a 0C0C token address on the launch review step. Off unless a build turns it on. */
export const OK_ADDRESS_ENABLED = process.env.NEXT_PUBLIC_OK_ADDRESS === "on";

/** Launch from an X post, and the wallet-link page for those launches. Off unless a build turns it on. */
export const XLAUNCH_ENABLED = process.env.NEXT_PUBLIC_XLAUNCH === "on";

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
  launchpad: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  feeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF",
  lpLocker: "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64",
  taxRouter: "0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D",
  platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A",
  mainToken: ZERO_ADDRESS,
  testToken: "0x345a50c1178CCc90A9F484f56B153f0651C5B0D0",
  testPool: "0x3559fC86e291266E366Cc342384Fb283cb42bd31",
  testLpNftId: 99742n,
  deployBlock: 79879987n,
} as const;

function envAddress(value: string | undefined, fallback: string): `0x${string}` {
  const next = (value || "").trim();
  return (next || fallback) as `0x${string}`;
}

export const LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS =
  process.env.NEXT_PUBLIC_LAUNCHPAD_TOKEN_DEPLOYER ||
  process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS ||
  "0x04dC30216042379926887F1B29beFF071c891233";

export const NONFUNGIBLE_POSITION_MANAGER_ADDRESS =
  process.env.NEXT_PUBLIC_POSITION_MANAGER_ADDRESS || "0x315e413A11AB0df498eF83873012430ca36638Ae";

/** Compiled creation bytecode of LaunchpadToken (single config source for web CREATE2 vanity/salt prediction). */
export const LAUNCHPAD_TOKEN_CREATION_CODE: `0x${string}` = "0x60a0806040523461025b57610e65803803809161001c8285610476565b833981019060608183031261025b5780516001600160401b03811161025b5782610047918301610499565b60208201519092906001600160401b03811161025b5760409161006b918401610499565b9101516001600160a01b0381169081810361025b5783516001600160401b03811161037c57600354600181811c9116801561046c575b602082101461035e57601f81116103fe575b50602094601f821160011461039b579481929394955f92610390575b50508160011b915f199060031b1c1916176003555b82516001600160401b03811161037c57600454600181811c91168015610372575b602082101461035e57601f81116102f0575b506020601f821160011461028d57819293945f92610282575b50508160011b915f199060031b1c1916176004555b8115610273576080526002546b033b2e3c9fd0803ce8000000810180911161025f57600255805f525f60205260405f206b033b2e3c9fd0803ce80000008154019055805f7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60206040516b033b2e3c9fd0803ce80000008152a36005546001600160a01b031690816101f1575b60405161097690816104ef823960805181818161012a01526101a50152f35b813b1561025b575f9160648392604051948593849263677ba3d360e01b845282600485015260248401526b033b2e3c9fd0803ce800000060448401525af1801561025057610240575b806101d2565b5f61024a91610476565b5f61023a565b6040513d5f823e3d90fd5b5f80fd5b634e487b7160e01b5f52601160045260245ffd5b63d92e233d60e01b5f5260045ffd5b015190505f80610130565b601f1982169060045f52805f20915f5b8181106102d8575095836001959697106102c0575b505050811b01600455610145565b01515f1960f88460031b161c191690555f80806102b2565b9192602060018192868b01518155019401920161029d565b818111156101175760045f52601f820160051c7f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b60208410610356575b81601f9101920160051c03905f5b828110610349575050610117565b5f8282015560010161033b565b5f915061032d565b634e487b7160e01b5f52602260045260245ffd5b90607f1690610105565b634e487b7160e01b5f52604160045260245ffd5b015190505f806100cf565b601f1982169560035f52805f20915f5b8881106103e6575083600195969798106103ce575b505050811b016003556100e4565b01515f1960f88460031b161c191690555f80806103c0565b919260206001819286850151815501940192016103ab565b818111156100b35760035f52601f820160051c7fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b60208410610464575b81601f9101920160051c03905f5b8281106104575750506100b3565b5f82820155600101610449565b5f915061043b565b90607f16906100a1565b601f909101601f19168101906001600160401b0382119082101761037c57604052565b81601f8201121561025b578051906001600160401b03821161037c57604051926104cd601f8401601f191660200185610476565b8284526020838301011161025b57815f9260208093018386015e830101529056fe6080806040526004361015610012575f80fd5b5f3560e01c90816306fdde031461054757508063095ea7b31461049f57806318160ddd1461048257806323b872dd1461044a57806330d172d514610422578063313ce5671461040757806332cb6b0c146103e157806342966c68146103c457806370a082311461038d57806379cc67901461035b57806395d89b4114610257578063a7bd3e9d1461018a578063a9059cbb14610159578063c45a0155146101155763dd62ed3e146100c1575f80fd5b34610111576040366003190112610111576100da610629565b6100e261063f565b6001600160a01b039182165f908152600160209081526040808320949093168252928352819020549051908152f35b5f80fd5b34610111575f366003190112610111576040517f00000000000000000000000000000000000000000000000000000000000000006001600160a01b03168152602090f35b346101115760403660031901126101115761017f610175610629565b602435903361072e565b602060405160018152f35b34610111576020366003190112610111576101a3610629565b7f00000000000000000000000000000000000000000000000000000000000000006001600160a01b0316330361024857600554906001600160a01b038216610239576001600160a01b031690811561022a576001600160a01b03191681176005557fdd832f055f005754aacb2ac44767f121c4385d726c00a3dc684c6183186722845f80a2005b63d92e233d60e01b5f5260045ffd5b632efb665b60e11b5f5260045ffd5b630636a15760e11b5f5260045ffd5b34610111575f366003190112610111576040515f6004548060011c90600181168015610351575b60208310811461033d5782855290811561031957506001146102bb575b6102b7836102ab81850382610655565b604051918291826105ff565b0390f35b91905060045f527f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b915f905b8082106102ff575090915081016020016102ab61029b565b9192600181602092548385880101520191019092916102e7565b60ff191660208086019190915291151560051b840190910191506102ab905061029b565b634e487b7160e01b5f52602260045260245ffd5b91607f169161027e565b346101115760403660031901126101115761038b610377610629565b6024359061038682338361068b565b610862565b005b34610111576020366003190112610111576001600160a01b036103ae610629565b165f525f602052602060405f2054604051908152f35b346101115760203660031901126101115761038b60043533610862565b34610111575f3660031901126101115760206040516b033b2e3c9fd0803ce80000008152f35b34610111575f36600319011261011157602060405160128152f35b34610111575f366003190112610111576005546040516001600160a01b039091168152602090f35b346101115760603660031901126101115761017f610466610629565b61046e61063f565b6044359161047d83338361068b565b61072e565b34610111575f366003190112610111576020600254604051908152f35b34610111576040366003190112610111576104b8610629565b602435903315610534576001600160a01b031690811561052157335f52600160205260405f20825f526020528060405f20556040519081527f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b92560203392a3602060405160018152f35b634a1406b160e11b5f525f60045260245ffd5b63e602df0560e01b5f525f60045260245ffd5b34610111575f366003190112610111575f6003548060011c906001811680156105f5575b60208310811461033d578285529081156103195750600114610597576102b7836102ab81850382610655565b91905060035f527fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b915f905b8082106105db575090915081016020016102ab61029b565b9192600181602092548385880101520191019092916105c3565b91607f169161056b565b602060409281835280519182918282860152018484015e5f828201840152601f01601f1916010190565b600435906001600160a01b038216820361011157565b602435906001600160a01b038216820361011157565b90601f8019910116810190811067ffffffffffffffff82111761067757604052565b634e487b7160e01b5f52604160045260245ffd5b6001600160a01b039081165f818152600160209081526040808320948616835293905291909120549291905f1984106106c5575b50505050565b82841061070b578015610534576001600160a01b03821615610521575f52600160205260405f209060018060a01b03165f5260205260405f20910390555f8080806106bf565b508290637dc7a0d960e11b5f5260018060a01b031660045260245260445260645ffd5b6001600160a01b031690811561084f576001600160a01b0316801561083c57815f525f60205260405f2054838110610821578390835f525f6020520360405f2055805f525f60205260405f2083815401905580827fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef6020604051878152a36005546001600160a01b0316806107c35750505050565b803b15610111575f9283606492604051968795869463677ba3d360e01b86526004860152602485015260448401525af1801561081657610806575b8080806106bf565b5f61081091610655565b5f6107fe565b6040513d5f823e3d90fd5b91905063391434e360e21b5f5260045260245260445260645ffd5b63ec442f0560e01b5f525f60045260245ffd5b634b637e8f60e11b5f525f60045260245ffd5b6001600160a01b0316801561084f57805f525f60205260405f2054828110610927578290825f525f6020520360405f205581600254036002555f817fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef6020604051868152a36005546001600160a01b031691826108de57505050565b823b156101115760645f9283604051958694859363677ba3d360e01b8552600485015282602485015260448401525af180156108165761091b5750565b5f61092591610655565b565b9063391434e360e21b5f5260045260245260445260645ffdfea264697066735822122099a15967ca4467724643a9d05b8a683442edf9a752944535663a98905291964764736f6c63430008210033";

export const LAUNCHPAD_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS, MAINNET_DEPLOYMENT.launchpad);
export const FEE_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.feeRouter);
export const LP_LOCKER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS, MAINNET_DEPLOYMENT.lpLocker);
export const TAX_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.taxRouter);
export const PLATFORM_TREASURY_ADDRESS = envAddress(
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY_ADDRESS,
  MAINNET_DEPLOYMENT.platformTreasury,
);
export const MAIN_TOKEN_ADDRESS = envAddress(process.env.NEXT_PUBLIC_MAIN_TOKEN_ADDRESS, MAINNET_DEPLOYMENT.mainToken);
// Without this the real OKPad token would be hidden as a fake of itself.
setOfficialToken(MAIN_TOKEN_ADDRESS);
export const HOLDER_DIVIDEND_FACTORY_ADDRESS = (
  process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS || "0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7"
).trim();
export const HOLDER_DIVIDEND_POOL_IMPLEMENTATION = "0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173";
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
  "0xf23b54765beb6cf53ce9d58d7e2a4e3e0eb0d723", // V15USD (V1.5 live E2E erc20_usdc_quote)
  "0x1c3bc7a3557321b1a1b154ac811610e21cb86be1", // V15DIV (V1.5 live E2E holder_dividend_auto_okb)
  "0x9b3a9c20c583b1f050088fa073cbb634a507badc", // V15TAX (V1.5 live E2E taxed_okb)
  "0xacdcc4d2c682b4911f46526618006e9444bee007", // TSTA (V1.5 live site test "Test A")
  "0x9a8bf712ceb556c6c3ac65584fc2cd4d6b85026c", // TSTB (V1.5 live site test "Test B")
  "0xf87c26940d4586cb428b309cad3889073f04fd57", // TSTC (V1.5 live site test "Test C")
  "0x312e716655f55c00b38c32d19da0e68dc368c527", // TSTD (V1.5 live site test "Test D")
  "0x1ed94b541fd8fa7be0b2cd32a9c4c7768e8f5bbe", // TSTE (V1.5 live site test "Test E")
  "0x2f3707deff5dda67120a92b8c55be04aea97f42a", // TSTF (V1.5 live site test "Test F")
  "0x8041fa07a8aa5f2d8f45daacf7bad5c31c812f6a", // TSTG (V1.5 live site test "Test G")
  "0xbcf3d8dbdaa5088778a7b6a80babdece3b34395a", // TSTH (V1.5 live site test "Test H")
  "0x4d8224ac4d138f11b22c8fce2672e59a1981a924", // V16USD (V1.6 live E2E erc20_usdc_quote)
  "0x96ae336a6db2548d24e7855b9ce5ec0546b54a69", // V16DIV (V1.6 live E2E holder_dividend_auto_okb)
  "0xd365f16cc68c2c877399b7efaf37bcc92a887e75", // V16TAX (V1.6 live E2E taxed_okb)
]);

/**
 * Public view of a launch snapshot: internal pre-launch verification tokens are removed
 * from `tokens`, so /api/snapshot and the server-rendered home page never carry them.
 * Protocol-level fields (fee router totals, pending buyback, launch fee) are on-chain
 * aggregates and are returned unchanged.
 */
export function publicLaunchSnapshot<T extends { tokens: readonly { address: string }[] }>(snapshot: T): T {
  const tokens = aggregateExploreTokens(snapshot.tokens);
  return tokens.length === snapshot.tokens.length ? snapshot : ({ ...snapshot, tokens } as T);
}

/** True when a token address is one of the internal pre-launch verification tokens (case-insensitive). */
export function isHiddenExploreToken(address: string | null | undefined): boolean {
  return typeof address === "string" && HIDDEN_EXPLORE_TOKENS.has(address.trim().toLowerCase());
}

type ListableToken = ImpersonationCandidate;

/**
 * Test launches kept off every public list, the same way impersonation tokens are:
 * hidden from Explore, search, trade pickers, tapes, profiles and the map, while their
 * volume, fees and launch count stay in the aggregate stats.
 *
 * A token is a test launch when its name is "OKPad Test" or starts with "Smoke "
 * (the live smoke script names tokens "Smoke <stamp>"), or its ticker is OKTEST.
 */
export function isTestLaunchToken(token: { address?: string | null; name?: string | null; symbol?: string | null } | string | null | undefined): boolean {
  if (!token || typeof token === "string") return false;
  const name = (token.name ?? "").trim().toLowerCase();
  const symbol = (token.symbol ?? "").trim().toUpperCase();
  if (name === "okpad test" || name.startsWith("smoke ")) return true;
  if (symbol === "OKTEST") return true;
  return false;
}

/**
 * True when a token is kept out of public lists: an internal verification token
 * (HIDDEN_EXPLORE_TOKENS) or a token that impersonates OKPad (see lib/impersonation.ts).
 * Pass the token row when available so the impersonation rule can read its name, ticker and links;
 * with only an address, recorded impersonation tokens are still matched.
 */
export function isHiddenFromPublicLists(token: ListableToken | string | null | undefined): boolean {
  if (!token) return false;
  if (typeof token === "string") return isHiddenExploreToken(token) || isImpersonationToken({ address: token });
  return isHiddenExploreToken(token.address) || isImpersonationToken(token) || isTestLaunchToken(token);
}

/**
 * Tokens whose activity counts toward public aggregate stats (homepage totals, token counts).
 * Internal verification tokens are excluded; impersonation tokens stay counted even though they
 * are hidden from lists.
 */
export function aggregateExploreTokens<T extends { address: string }>(tokens: readonly T[]): T[] {
  return tokens.filter((token) => !isHiddenExploreToken(token.address));
}

/** Returns the tokens shown in the default public feeds (Explore, Trade picker, Leaderboard). */
export function visibleExploreTokens<T extends ListableToken>(tokens: readonly T[]): T[] {
  return tokens.filter((token) => !isHiddenFromPublicLists(token));
}

/**
 * Returns the tape rows (trades) that belong to tokens shown in the public feeds.
 * `tokens` lets the impersonation rule classify tape rows by the traded token's name, ticker and links.
 */
export function visibleExploreTape<T extends { token: string }>(
  tape: readonly T[],
  tokens: readonly ListableToken[] = [],
): T[] {
  const impersonating = new Set(
    tokens.filter((token) => isImpersonationToken(token) || isTestLaunchToken(token)).map((token) => token.address.toLowerCase()),
  );
  return tape.filter(
    (item) => !isHiddenFromPublicLists(item.token) && !impersonating.has(item.token.toLowerCase()),
  );
}

/**
 * Picks the token the Trade tab shows: the selected token when it is publicly listed,
 * otherwise the first publicly listed token. Hidden verification tokens are never
 * selected by default. `known` is the last row of a selected token that the list leaves out, which happens
 * with very many launches: the trade form must never move to another token on its own.
 * Returns null when no public token exists.
 */
export function defaultPublicTradeToken<T extends ListableToken>(
  tokens: readonly T[],
  selected: string | null | undefined,
  known: T | null = null,
): T | null {
  const visible = visibleExploreTokens(tokens);
  if (selected) {
    const match = visible.find((token) => token.address.toLowerCase() === selected.trim().toLowerCase());
    if (match) return match;
    if (known && known.address.toLowerCase() === selected.trim().toLowerCase() && !isHiddenFromPublicLists(known)) return known;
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
  if (aggregateExploreTokens(tokens).length === 0) return 0n;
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
 * matched case-insensitively; the loaded row is kept when both lists contain a token, taking the
 * launch factory from the chain row when the loaded one lacks it.
 */
export function mergeCollectTokens<T extends { address: string; factory?: string }>(loaded: readonly T[], fromChain: readonly T[]): T[] {
  const merged = new Map<string, T>();
  for (const token of loaded) merged.set(token.address.toLowerCase(), token);
  for (const token of fromChain) {
    const key = token.address.toLowerCase();
    const known = merged.get(key);
    if (!known) merged.set(key, token);
    else if (!known.factory && token.factory) merged.set(key, { ...known, factory: token.factory });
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

