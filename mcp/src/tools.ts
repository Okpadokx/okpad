import {
  decodeFunctionData,
  getAddress,
  isAddress,
  type Hex,
  type PublicClient,
} from "viem";
import {
  LAUNCH_FEE_WEI,
  QUOTE_ASSETS,
  QUOTE_CATEGORIES,
  XLAYER_MAINNET_ADDRESSES,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_MAINNET_FALLBACK_RPC_URL,
  XLAYER_MAINNET_RPC_URL,
  ZERO_ADDRESS,
  buildPartnerLaunchPlan,
  createOkpadPublicClient,
  directLaunchFactoryAbi,
  encodeBatchClaimForDividends,
  encodeClaimDividends,
  encodeClaimForDividends,
  encodeSyncDividendRewards,
  getProtocolSnapshot,
  getProtocolOwnership,
  holderDividendFactoryAbi,
  getDividendPoolForToken,
  getDividendPoolState,
  getLivePoolMarketStats,
  getLivePoolRecentTrades,
  MarketDataError,
  lpLockerAbi,
  previewPartnerFeeSplit,
  quoteByAddress,
  quoteCategory,
  currentSuite,
  findTokenSuite,
  suiteForToken,
  legacySuites,
  type ProtocolSuite,
  type Address,
  type PartnerLaunchRequest,
  type QuoteCategory,
  ANTI_SNIPE_MODE_NAMES,
  V2_MAX_EXEMPT_WALLETS,
  V2_MAX_TAX_BPS,
  XLAYER_MAINNET_UNISWAP_V4_ADDRESSES,
  antiMevWindow,
  antiSnipeModeName,
  computeAntiSnipeFee,
  parseAntiSnipeMode,
  validateV2LaunchConfig,
  type V2LaunchConfig,
} from "@okpad/sdk";

const positionManagerOwnerAbi = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const OFFLINE_BUILD = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const addressSchema = { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "0x-prefixed EVM address" };
const uintString = (description: string) => ({
  type: "string",
  pattern: "^[0-9]+$",
  description: `${description} (decimal integer string, wei-exact)`,
});

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: "okpad_list_quotes",
    description:
      "List the 29 verified X Layer Mainnet (196) quote pairs supported by OKPad, optionally filtered by category: native, stable, bluechip, or xstock." + (QUOTE_CATEGORIES.includes("okpad") ? " Category okpad lists other OKPad coins a new coin can be paired with; a coin paired with one is priced in it and falls with it." : ""),
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: [...QUOTE_CATEGORIES], description: "Optional category filter" },
      },
      additionalProperties: false,
    },
    annotations: { ...OFFLINE_BUILD, openWorldHint: false },
  },
  {
    name: "okpad_get_protocol_state",
    description:
      "Read live OKPad protocol state from X Layer Mainnet (196): tokenCount, allowedQuoteCount, launchFeeOKB, totalFeesCollected, pendingBuybackOKB, main token status, and the HolderDividendFactory address.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_get_token",
    description:
      "Read live info for an OKPad launch token on X Layer Mainnet (196): creator, fee recipient, pool, quote metadata, extra tax, LP NFT id and whether the LP NFT is locked in LpLocker.",
    inputSchema: {
      type: "object",
      properties: { token: { ...addressSchema, description: "Launch token address" } },
      required: ["token"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_calculate_fee_split",
    description:
      "Compute the exact 70/10/20 OKPad fee split in wei. With holderDividendsEnabled=true, 100% of the 70% creator share goes to holders (binary, all-or-nothing).",
    inputSchema: {
      type: "object",
      properties: {
        totalFeeWei: uintString("Total fee amount in wei"),
        holderDividendsEnabled: { type: "boolean", description: "Binary Holder Dividends mode (default false)" },
      },
      required: ["totalFeeWei"],
      additionalProperties: false,
    },
    annotations: OFFLINE_BUILD,
  },
  {
    name: "okpad_predict_dividend_pool",
    description:
      "Call HolderDividendFactory.predictPool(token) on live X Layer Mainnet (196) to get the deterministic HolderDividendPool address for a launch token, plus whether it is already deployed.",
    inputSchema: {
      type: "object",
      properties: { token: { ...addressSchema, description: "Launch token address (or predicted launch token)" } },
      required: ["token"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_build_launch_tx",
    description:
      "Build a validated unsigned OKPad launch transaction (DirectLaunchFactory.launch or launchQuoted) for X Layer Mainnet (196). Returns to, data, value, and chainId 196. Never signs or sends.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Token name (1..32 UTF-8 bytes)" },
        symbol: { type: "string", description: "Token symbol (1..12 UTF-8 bytes)" },
        creator: { ...addressSchema, description: "Wallet that will send the launch (msg.sender)" },
        metadataURI: { type: "string", description: "Optional metadata URI (max 2048 bytes)" },
        quote: { type: "string", description: "Quote symbol or address (default OKB)" },
        preset: { type: "integer", enum: [0, 1, 2], description: "Starting market-cap preset (default 0)" },
        salt: { type: "string", pattern: "^0x[0-9a-fA-F]{64}$", description: "Optional bytes32 CREATE2 salt" },
        extraTaxBps: { type: "integer", minimum: 0, maximum: 500, description: "Optional immutable extra tax bps" },
        holderDividendsEnabled: { type: "boolean", description: "Binary Holder Dividends toggle (default false)" },
        feeRecipient: { ...addressSchema, description: "Creator fee recipient when Holder Dividends are off" },
        partnerId: { type: "string", description: "Optional partner id (default okpad-mcp)" },
        partnerTreasury: { ...addressSchema, description: "Optional partner treasury used when dividends are off" },
        initialOkbBuyWei: uintString("Optional initial OKB buy (OKB quote only)"),
        quoteBuyAmount: uintString("Optional initial ERC-20 quote buy (non-OKB quotes)"),
        minTokensOut: uintString("Optional minimum tokens out for the initial buy"),
        offline: {
          type: "boolean",
          description:
            "If true, skip live reads. Holder Dividends launches pass the HolderDividendFactory as feeRecipient (V1.3), so no prediction is required.",
        },
        predictedDividendPool: { ...addressSchema, description: "Optional precomputed dividend pool, reported in the plan (not used as feeRecipient)" },
      },
      required: ["name", "symbol", "creator"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_build_dividend_tx",
    description:
      "Build unsigned calldata for an automatic HolderDividendPool action: claim (fallback pull by the holder), claimFor (permissionless push to one holder), batchClaimFor (permissionless push to many holders), or syncRewards (collect LP fees, pull from FeeRouter, and close the payout round when the 5-minute minimum window has elapsed). For dividend tokens, only the pool may collect LP fees, so always use syncRewards instead of LpLocker.collectFeesForToken. Holders earn automatically by holding; there is no staking. Never signs or sends.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["claim", "claimFor", "batchClaimFor", "syncRewards"] },
        pool: { ...addressSchema, description: "HolderDividendPool address" },
        token: { ...addressSchema, description: "Launch token address (pool resolved via HolderDividendFactory)" },
        holder: { ...addressSchema, description: "Holder address (required for claimFor)" },
        holders: { type: "array", items: addressSchema, description: "Holder addresses (required for batchClaimFor)" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_v2_calculate_antisnipe_fee",
    description:
      "Compute the OKPad V2 Uniswap V4 anti-snipe launch fee at a timestamp offset, exactly as OKPadV2Hook.quoteEffectiveFeePips: linear decay from launchFeePips to baseFeePips over the selected window (Off = constant base fee, Fast3s = 3s, Medium20s = 20s, Slow60s = 60s). Fees are Uniswap V4 pips (1e-6; 10000 pips = 1%). Offline.",
    inputSchema: {
      type: "object",
      properties: {
        antiSnipeMode: {
          oneOf: [
            { type: "string", enum: [...ANTI_SNIPE_MODE_NAMES, "0", "1", "2", "3"] },
            { type: "integer", enum: [0, 1, 2, 3] },
          ],
          description: "Off, Fast3s, Medium20s, Slow60s (or 0..3)",
        },
        baseFeePips: { type: "integer", minimum: 0, maximum: 100000, description: "Base LP fee in pips after decay (max 100000 = 10%)" },
        launchFeePips: { type: "integer", minimum: 0, maximum: 500000, description: "Starting LP fee in pips at launch (max 500000 = 50%)" },
        elapsedSeconds: { type: "integer", description: "Seconds since pool launch (may be negative for before-launch). Default 0." },
        launchTimestamp: uintString("Optional absolute launch timestamp (use with timestamp)"),
        timestamp: uintString("Optional absolute timestamp to quote (use with launchTimestamp)"),
        exempt: { type: "boolean", description: "True if the trader is on the pool's snipe-exempt list (pays baseFeePips)" },
        curve: { type: "boolean", description: "If true, also return the fee at every whole second from 0 through duration + 1" },
      },
      required: ["antiSnipeMode", "baseFeePips", "launchFeePips"],
      additionalProperties: false,
    },
    annotations: OFFLINE_BUILD,
  },
  {
    name: "okpad_v2_validate_launch_config",
    description:
      "Validate a full OKPad V2 launch config against OKPadV2Factory.registerAndInitializePool and OKPadV2Hook.registerPool: buy/sell tax caps (<= 500 bps each), up to 32 exempt wallets, anti-snipe mode, fee pips bounds, partner fee, modular antiMev/autoBurn/deepenLp flags, and the binary Holder Dividends rule (100% to holders or 100% to creator, no 50/50). Returns resolved params and module flags. Offline.",
    inputSchema: {
      type: "object",
      properties: {
        launchToken: addressSchema,
        quoteToken: addressSchema,
        feeRecipient: addressSchema,
        partnerFeeRecipient: addressSchema,
        partnerFeeBps: { type: "integer", minimum: 0 },
        buyTaxBps: { type: "integer", minimum: 0 },
        sellTaxBps: { type: "integer", minimum: 0 },
        baseFeePips: { type: "integer", minimum: 0 },
        launchFeePips: { type: "integer", minimum: 0 },
        tickSpacing: { type: "integer" },
        sqrtPriceX96: uintString("Initial sqrtPriceX96"),
        antiSnipeMode: { description: "Off, Fast3s, Medium20s, Slow60s (or 0..3)" },
        modules: {
          type: "object",
          properties: {
            antiMev: { type: "boolean" },
            autoBurn: { type: "boolean" },
            deepenLp: { type: "boolean" },
            autoBurnBps: { type: "integer", minimum: 0 },
            deepenLpBps: { type: "integer", minimum: 0 },
            antiMevMaxSwapBps: { type: "integer", minimum: 0 },
          },
          additionalProperties: false,
        },
        holderDividendsEnabled: { type: "boolean", description: "Binary Holder Dividends toggle" },
        holderDividendShareBps: {
          type: "integer",
          description: "Optional explicit holder share of the creator fee: only 0 or 10000 are valid",
        },
        editableProfile: { type: "boolean" },
        metadataURI: { type: "string" },
        exemptWallets: { type: "array", items: addressSchema, description: "Up to 32 snipe-exempt wallets" },
      },
      required: ["launchToken", "quoteToken", "tickSpacing", "sqrtPriceX96", "antiSnipeMode"],
      additionalProperties: true,
    },
    annotations: OFFLINE_BUILD,
  },
  {
    name: "okpad_get_dividend_pool",
    description:
      "Read live automatic HolderDividendPool state on X Layer Mainnet (196) for any launch token (or pool address) plus optional holder account: deployed status, fee sharing reward asset, rounds paid, last round amount, amount waiting for the next round, eligible balance, pending dividends, and totals.",
    inputSchema: {
      type: "object",
      properties: {
        token: { ...addressSchema, description: "Launch token address (resolves pool via HolderDividendFactory)" },
        pool: { ...addressSchema, description: "HolderDividendPool address (optional when token is provided)" },
        account: { ...addressSchema, description: "Optional holder wallet address to query eligible balance and pending dividends" },
        asset: { ...addressSchema, description: "Optional reward asset address (defaults to native OKB 0x000...000)" },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_get_pool_market_stats",
    description:
      "Read live 24h USD volume, 24h % price change, transaction counts, latest price, and optional recent trades for an OKPad Uniswap V3 pool on X Layer Mainnet (196).",
    inputSchema: {
      type: "object",
      properties: {
        pool: { ...addressSchema, description: "Uniswap V3 pool address on X Layer Mainnet (196)" },
        includeRecentTrades: {
          type: "boolean",
          description: "If true, also fetch recent pool trades from GeckoTerminal (default false)",
        },
      },
      required: ["pool"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

export class ToolInputError extends Error {}

type Args = Record<string, unknown>;

function asArgs(value: unknown): Args {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new ToolInputError("arguments must be an object");
  return value as Args;
}

function requireAddress(args: Args, key: string): Address {
  const v = args[key];
  if (typeof v !== "string" || !isAddress(v, { strict: false })) {
    throw new ToolInputError(`${key} must be a 0x-prefixed 20-byte address`);
  }
  return getAddress(v);
}

function optionalAddress(args: Args, key: string): Address | undefined {
  return args[key] === undefined ? undefined : requireAddress(args, key);
}

function requireString(args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== "string") throw new ToolInputError(`${key} must be a string`);
  return v;
}

function optionalString(args: Args, key: string): string | undefined {
  const v = args[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new ToolInputError(`${key} must be a string`);
  return v;
}

function optionalBool(args: Args, key: string): boolean | undefined {
  const v = args[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new ToolInputError(`${key} must be a boolean`);
  return v;
}

function parseUint(value: unknown, key: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return BigInt(value);
  throw new ToolInputError(`${key} must be a non-negative integer (decimal string recommended)`);
}

function optionalUint(args: Args, key: string): bigint | undefined {
  return args[key] === undefined ? undefined : parseUint(args[key], key);
}

/** Runs a read against the primary X Layer RPC, failing over to the OKX RPC. */
export async function withRpcFailover<T>(fn: (client: PublicClient, rpcUrl: string) => Promise<T>): Promise<{
  result: T;
  rpcUrl: string;
}> {
  const urls = [process.env.OKPAD_RPC_URL, XLAYER_MAINNET_RPC_URL, XLAYER_MAINNET_FALLBACK_RPC_URL].filter(
    (u): u is string => typeof u === "string" && u.length > 0,
  );
  let lastError: unknown;
  for (const url of urls) {
    try {
      const client = createOkpadPublicClient(url);
      const chainId = await client.getChainId();
      if (chainId !== XLAYER_MAINNET_CHAIN_ID) throw new Error(`RPC ${url} returned chainId ${chainId}, expected 196`);
      return { result: await fn(client, url), rpcUrl: url };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`All X Layer RPC endpoints failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function quoteJson(q: (typeof QUOTE_ASSETS)[number]) {
  return {
    symbol: q.symbol,
    name: q.name,
    address: q.address,
    decimals: q.decimals,
    category: quoteCategory(q),
    ticker: q.ticker ?? null,
    presets: q.presets.map((p) => ({ preset: p.id, label: p.label, amount: p.amount })),
  };
}

async function listQuotes(args: Args) {
  const category = optionalString(args, "category");
  if (category !== undefined && !QUOTE_CATEGORIES.includes(category as QuoteCategory)) {
    throw new ToolInputError(`category must be one of ${QUOTE_CATEGORIES.join(", ")}`);
  }
  const quotes = QUOTE_ASSETS.filter((q) => category === undefined || quoteCategory(q) === category);
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    totalVerifiedQuotes: QUOTE_ASSETS.length,
    category: category ?? "all",
    count: quotes.length,
    quotes: quotes.map(quoteJson),
  };
}

async function protocolState() {
  const { result, rpcUrl } = await withRpcFailover(async (client) => {
    const [snapshot, blockNumber, dividendCode] = await Promise.all([
      getProtocolSnapshot(client),
      client.getBlockNumber(),
      client.getCode({ address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory }),
    ]);
    const ownership = await getProtocolOwnership({ client }).catch(() => []);
    return { snapshot, blockNumber, dividendDeployed: !!dividendCode && dividendCode !== "0x", ownership };
  });
  const s = result.snapshot;
  const ownership = result.ownership;
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    blockNumber: result.blockNumber,
    contracts: {
      DirectLaunchFactory: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
      FeeRouter: XLAYER_MAINNET_ADDRESSES.FeeRouter,
      LpLocker: XLAYER_MAINNET_ADDRESSES.LpLocker,
      TaxRouter: XLAYER_MAINNET_ADDRESSES.TaxRouter,
      HolderDividendFactory: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
      platformTreasury: XLAYER_MAINNET_ADDRESSES.PLATFORM_TREASURY,
    },
    previousSuites: legacySuites().map((suite) => ({
      label: suite.label,
      DirectLaunchFactory: suite.factory,
      FeeRouter: suite.feeRouter,
      LpLocker: suite.lpLocker,
      TaxRouter: suite.taxRouter,
      HolderDividendFactory: suite.dividendFactory,
    })),
    holderDividendFactoryDeployed: result.dividendDeployed,
    tokenCount: s.tokenCount,
    allowedQuoteCount: s.allowedQuoteCount,
    launchFeeOKB: s.launchFeeOKB,
    totalFeesCollected: s.totalFeesCollected,
    pendingBuybackOKB: s.pendingBuybackOKB,
    treasuryFees: s.treasuryFees,
    mainToken: s.mainToken,
    mainTokenLocked: s.mainTokenLocked,
    /** Two-step ownership (Ownable2Step) per ownable contract; twoStep is false for single-step V1.5 contracts. */
    ownership: ownership.map((o) => ({
      contract: o.contract,
      address: o.address,
      owner: o.owner,
      twoStep: o.twoStep,
      pendingOwner: o.pendingOwner,
      transferPending: o.transferPending,
    })),
  };
}

async function getToken(args: Args) {
  const token = requireAddress(args, "token");
  const { result, rpcUrl } = await withRpcFailover(async (client) => {
    // The factory that launched the token decides its suite: tokens from an earlier suite keep
    // that suite's locker and dividend factory after the current suite changes.
    const suite = await findTokenSuite(token, client);
    const isLaunchToken = suite !== null;
    if (!suite) return { suite: currentSuite(), isLaunchToken, info: null, lockedPositionId: 0n, lpNftOwner: null, pool: null, deployedPool: null };
    const factory = suite.factory;
    const info = await client.readContract({
      address: factory,
      abi: directLaunchFactoryAbi,
      functionName: "getTokenInfo",
      args: [token],
    });
    const lockedPositionId = await client.readContract({
      address: suite.lpLocker,
      abi: lpLockerAbi,
      functionName: "positionOf",
      args: [token],
    });
    const lpNftOwner =
      lockedPositionId === 0n
        ? null
        : await client.readContract({
            address: XLAYER_MAINNET_ADDRESSES.NonfungiblePositionManager,
            abi: positionManagerOwnerAbi,
            functionName: "ownerOf",
            args: [lockedPositionId],
          });
    const [pool, deployedPool] = await Promise.all([
      client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      }),
      client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      }),
    ]);
    return { suite, isLaunchToken, info, lockedPositionId, lpNftOwner, pool, deployedPool };
  });

  if (!result.isLaunchToken || !result.info) {
    return { chainId: XLAYER_MAINNET_CHAIN_ID, rpcUrl, token, isLaunchToken: false };
  }
  const info = result.info;
  const quote = quoteByAddress(info.quote);
  const lpLocked =
    result.lockedPositionId !== 0n &&
    result.lockedPositionId === info.positionId &&
    result.lpNftOwner !== null &&
    result.lpNftOwner.toLowerCase() === result.suite.lpLocker.toLowerCase();
  const dividendsEnabled =
    result.pool !== null && info.feeRecipient.toLowerCase() === result.pool.toLowerCase();
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    isLaunchToken: true,
    suite: result.suite.label,
    launchFactory: result.suite.factory,
    token: info.token,
    name: info.name,
    symbol: info.symbol,
    metadataURI: info.metadataURI,
    creator: info.creator,
    feeRecipient: info.feeRecipient,
    createdAt: info.createdAt,
    pool: info.pool,
    tokenIsToken0: info.tokenIsToken0,
    positionId: info.positionId,
    lpLockerPositionId: result.lockedPositionId,
    lpNftOwner: result.lpNftOwner,
    lpLocked,
    extraTaxBps: info.extraTaxBps,
    startingMc: info.startingMc,
    startingMcOkb: info.startingMcOkb,
    quote: {
      address: info.quote,
      symbol: quote?.symbol ?? null,
      name: quote?.name ?? null,
      decimals: info.quoteDecimals,
      category: quote ? quoteCategory(quote) : null,
      verified: quote !== undefined,
    },
    holderDividends: {
      enabled: dividendsEnabled,
      predictedPool: result.pool,
      deployedPool: result.deployedPool === ZERO_ADDRESS ? null : result.deployedPool,
    },
  };
}

async function feeSplit(args: Args) {
  if (args.totalFeeWei === undefined) throw new ToolInputError("totalFeeWei is required");
  const total = parseUint(args.totalFeeWei, "totalFeeWei");
  const enabled = optionalBool(args, "holderDividendsEnabled") ?? false;
  const p = previewPartnerFeeSplit(total, enabled);
  return {
    totalFeeWei: p.totalFeeWei,
    splitBps: { creator: 7000, treasury: 1000, buyback: 2000 },
    creatorShareWei: p.creatorShareWei,
    treasuryShareWei: p.treasuryShareWei,
    buybackShareWei: p.buybackShareWei,
    holderDividendsEnabled: enabled,
    creatorWalletWei: p.creatorWalletWei,
    holderDividendsWei: p.holderDividendsWei,
    conserved: p.creatorShareWei + p.treasuryShareWei + p.buybackShareWei === p.totalFeeWei,
    rule: enabled
      ? "Holder Dividends enabled: 100% of the 70% creator share goes to holders."
      : "Standard mode: 70% creator share goes to the creator fee recipient.",
  };
}

async function predictDividendPool(args: Args) {
  const token = requireAddress(args, "token");
  if (token === ZERO_ADDRESS) throw new ToolInputError("token must not be the zero address");
  const { result, rpcUrl } = await withRpcFailover(async (client) => {
    const suite = await suiteForToken(token, client);
    const [predictedPool, deployedPool] = await Promise.all([
      client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      }),
      client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      }),
    ]);
    return { suite, predictedPool, deployedPool };
  });
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    holderDividendFactory: result.suite.dividendFactory,
    suite: result.suite.label,
    token,
    predictedPool: result.predictedPool,
    deployed: result.deployedPool !== ZERO_ADDRESS,
    deployedPool: result.deployedPool === ZERO_ADDRESS ? null : result.deployedPool,
  };
}

function planToJson(plan: Awaited<ReturnType<typeof buildPartnerLaunchPlan>>) {
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: plan.tx.data });
  return {
    ...plan,
    tx: { ...plan.tx, functionName: decoded.functionName },
  };
}

async function buildLaunchTx(args: Args) {
  const name = requireString(args, "name");
  const symbol = requireString(args, "symbol");
  const creator = requireAddress(args, "creator");
  const presetRaw = args.preset;
  if (presetRaw !== undefined && presetRaw !== 0 && presetRaw !== 1 && presetRaw !== 2) {
    throw new ToolInputError("preset must be 0, 1, or 2");
  }
  const extraTaxBps = args.extraTaxBps;
  if (extraTaxBps !== undefined && (typeof extraTaxBps !== "number" || !Number.isInteger(extraTaxBps))) {
    throw new ToolInputError("extraTaxBps must be an integer");
  }
  const holderDividendsEnabled = optionalBool(args, "holderDividendsEnabled");
  const offline = optionalBool(args, "offline") ?? false;
  const predictedDividendPool = optionalAddress(args, "predictedDividendPool");

  const request: PartnerLaunchRequest = {
    name,
    symbol,
    creator,
    metadataURI: optionalString(args, "metadataURI"),
    quote: optionalString(args, "quote"),
    preset: presetRaw as 0 | 1 | 2 | undefined,
    salt: optionalString(args, "salt") as Hex | undefined,
    extraTaxBps: extraTaxBps as number | undefined,
    holderDividendsEnabled,
    feeRecipient: optionalAddress(args, "feeRecipient"),
    initialOkbBuyWei: optionalUint(args, "initialOkbBuyWei"),
    quoteBuyAmount: optionalUint(args, "quoteBuyAmount"),
    minTokensOut: optionalUint(args, "minTokensOut"),
    predictedDividendPool,
  };

  const partnerTreasury = optionalAddress(args, "partnerTreasury");
  const config = {
    partnerId: optionalString(args, "partnerId") ?? "okpad-mcp",
    displayName: "OKPad Agent MCP",
    partnerTreasury,
  };

  try {
    if (offline) {
      const plan = await buildPartnerLaunchPlan(config, request, {
        resolver: {
          async predictToken() {
            throw new Error("offline mode cannot predict tokens");
          },
          async predictPool() {
            throw new Error("offline mode cannot predict pools");
          },
        },
      });
      return { ...planToJson(plan), predictionSource: predictedDividendPool ? "provided" : "none", launchFeeWeiExpected: LAUNCH_FEE_WEI };
    }
    if (predictedDividendPool || !(holderDividendsEnabled ?? false)) {
      const plan = await buildPartnerLaunchPlan(config, request);
      return { ...planToJson(plan), predictionSource: predictedDividendPool ? "provided" : "none" };
    }
    const { result, rpcUrl } = await withRpcFailover(async (client) => buildPartnerLaunchPlan(config, request, { client }));
    return { ...planToJson(result), predictionSource: "live-xlayer-196", rpcUrl };
  } catch (err) {
    if (err instanceof ToolInputError) throw err;
    throw new ToolInputError(err instanceof Error ? err.message : String(err));
  }
}

async function buildDividendTx(args: Args) {
  const action = requireString(args, "action");
  if (!["claim", "claimFor", "batchClaimFor", "syncRewards"].includes(action)) {
    throw new ToolInputError("action must be one of claim, claimFor, batchClaimFor, syncRewards");
  }
  let pool = optionalAddress(args, "pool");
  const token = optionalAddress(args, "token");
  let poolSource = "provided";
  if (!pool) {
    if (!token) throw new ToolInputError("provide pool or token");
    const resolved = await withRpcFailover(async (client) => {
      const suite = await suiteForToken(token, client);
      const deployed = await client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      });
      if (deployed !== ZERO_ADDRESS) return { pool: deployed, source: "deployed" };
      const predicted = await client.readContract({
        address: suite.dividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      });
      return { pool: predicted, source: "predicted-not-deployed" };
    });
    pool = resolved.result.pool;
    poolSource = resolved.result.source;
  }

  let data: Hex;
  let holder: Address | null = null;
  let holders: Address[] | null = null;
  if (action === "claim") {
    data = encodeClaimDividends();
  } else if (action === "claimFor") {
    const h = optionalAddress(args, "holder");
    if (!h) throw new ToolInputError("holder is required for claimFor");
    holder = h;
    data = encodeClaimForDividends(h);
  } else if (action === "batchClaimFor") {
    const list = args.holders;
    if (!Array.isArray(list) || list.length === 0) throw new ToolInputError("holders must be a non-empty array for batchClaimFor");
    holders = list.map((item, i) => {
      if (typeof item !== "string" || !isAddress(item, { strict: false })) {
        throw new ToolInputError("holders[" + i + "] must be a 0x-prefixed 20-byte address");
      }
      return getAddress(item);
    });
    data = encodeBatchClaimForDividends(holders);
  } else {
    data = encodeSyncDividendRewards();
  }

  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    action,
    pool,
    poolSource,
    token: token ?? null,
    holder,
    holders,
    tx: { to: pool, data, value: 0n, valueHex: "0x0", chainId: XLAYER_MAINNET_CHAIN_ID, ...(action === "syncRewards" ? { recommendedMinGas: 2_000_000n } : {}) },
    note:
      action === "syncRewards"
        ? "Permissionless: collects LP fees, pulls from FeeRouter, and closes the current payout round once the 5-minute minimum window has elapsed (calling earlier still syncs fees without closing the round). For dividend tokens, only the pool may collect LP fees."
        : "Holders earn automatically. claim is the fallback pull; claimFor and batchClaimFor push payouts to the holders themselves.",
  };
}

function requireInt(args: Args, key: string): number {
  const v = args[key];
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^-?[0-9]+$/.test(v)) return Number(v);
  throw new ToolInputError(`${key} must be an integer`);
}

function parseModeArg(value: unknown): number {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new ToolInputError("antiSnipeMode must be Off, Fast3s, Medium20s, Slow60s, or 0..3");
  }
  try {
    return parseAntiSnipeMode(value);
  } catch (err) {
    throw new ToolInputError(err instanceof Error ? err.message : String(err));
  }
}

async function v2AntiSnipeFee(args: Args) {
  if (args.antiSnipeMode === undefined) throw new ToolInputError("antiSnipeMode is required");
  const mode = parseModeArg(args.antiSnipeMode);
  if (args.baseFeePips === undefined) throw new ToolInputError("baseFeePips is required");
  if (args.launchFeePips === undefined) throw new ToolInputError("launchFeePips is required");
  const baseFeePips = requireInt(args, "baseFeePips");
  const launchFeePips = requireInt(args, "launchFeePips");
  const exempt = optionalBool(args, "exempt") ?? false;

  let elapsedSeconds: bigint | undefined;
  let launchTimestamp: bigint | undefined;
  let timestamp: bigint | undefined;
  if (args.elapsedSeconds !== undefined) {
    elapsedSeconds = BigInt(requireInt(args, "elapsedSeconds"));
  } else if (args.launchTimestamp !== undefined || args.timestamp !== undefined) {
    if (args.launchTimestamp === undefined || args.timestamp === undefined) {
      throw new ToolInputError("launchTimestamp and timestamp must be provided together");
    }
    launchTimestamp = parseUint(args.launchTimestamp, "launchTimestamp");
    timestamp = parseUint(args.timestamp, "timestamp");
  }

  let r;
  try {
    r = computeAntiSnipeFee({
      antiSnipeMode: mode,
      baseFeePips,
      launchFeePips,
      elapsedSeconds,
      launchTimestamp,
      timestamp,
      exempt,
    });
  } catch (err) {
    throw new ToolInputError(err instanceof Error ? err.message : String(err));
  }

  const includeCurve = optionalBool(args, "curve") ?? false;
  const curve = includeCurve
    ? Array.from({ length: r.durationSeconds + 2 }, (_, t) => {
        const c = computeAntiSnipeFee({ antiSnipeMode: mode, baseFeePips, launchFeePips, elapsedSeconds: t, exempt });
        return { elapsedSeconds: t, effectiveFeePips: c.effectiveFeePips, effectiveFeeBps: c.effectiveFeeBps };
      })
    : undefined;

  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    uniswapV4PoolManager: XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.PoolManager,
    antiSnipeMode: r.antiSnipeMode,
    antiSnipeModeName: r.antiSnipeModeName,
    durationSeconds: r.durationSeconds,
    antiMevWindowSeconds: antiMevWindow(r.antiSnipeMode),
    elapsedSeconds: r.elapsedSeconds,
    baseFeePips: r.baseFeePips,
    launchFeePips: r.launchFeePips,
    effectiveFeePips: r.effectiveFeePips,
    effectiveFeeBps: r.effectiveFeeBps,
    effectiveFeePercent: r.effectiveFeePercent,
    decayActive: r.decayActive,
    exempt: r.exempt,
    units: "Uniswap V4 pips (1e-6): 10000 pips = 1% = 100 bps",
    formula:
      "effectiveFeePips = baseFeePips + (launchFeePips - baseFeePips) * (duration - elapsed) / duration, for 0 < elapsed < duration; launchFeePips at elapsed <= 0; baseFeePips at elapsed >= duration, when Off, or when exempt",
    ...(curve ? { curve } : {}),
  };
}

async function v2ValidateLaunchConfig(args: Args) {
  const result = validateV2LaunchConfig(args as unknown as V2LaunchConfig);
  const mode =
    result.ok && result.params
      ? { value: result.params.antiSnipeMode, name: antiSnipeModeName(result.params.antiSnipeMode) }
      : null;
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    ok: result.ok,
    errors: result.errors,
    antiSnipeMode: mode,
    moduleFlags: result.moduleFlags ?? null,
    distinctExemptWallets: result.distinctExemptWallets ?? null,
    resolvedParams: result.params ?? null,
    limits: {
      maxTaxBps: V2_MAX_TAX_BPS,
      maxExemptWallets: V2_MAX_EXEMPT_WALLETS,
      maxBaseFeePips: 100_000,
      maxLaunchFeePips: 500_000,
      maxPartnerFeeBps: 500,
      maxModuleAllocationBps: 5_000,
    },
    holderDividendsRule:
      "Binary: holderDividendsEnabled=true routes 100% of the 70% creator share to the token's HolderDividendPool; false routes 100% to the creator fee recipient. No partial splits.",
  };
}

async function getDividendPool(args: Args) {
  const token = optionalAddress(args, "token");
  const poolArg = optionalAddress(args, "pool");
  const account = optionalAddress(args, "account");
  const asset = optionalAddress(args, "asset");
  if (!token && !poolArg) {
    throw new ToolInputError("provide token or pool");
  }

  const { result, rpcUrl } = await withRpcFailover(async (client) => {
    const lookup = token ? await getDividendPoolForToken(token, { client }) : null;
    const targetPool = poolArg ?? lookup!.pool;
    const state = await getDividendPoolState(targetPool, account, { client });
    return { lookup, state };
  });

  const { lookup, state } = result;
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    factory: lookup?.factory ?? XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
    poolImplementation: XLAYER_MAINNET_ADDRESSES.HolderDividendPoolImplementation,
    token: token ?? state.launchToken,
    pool: state.pool,
    deployed: state.deployed,
    predictedPool: lookup?.predictedPool ?? null,
    feeRouter: state.feeRouter,
    account: state.account,
    feeSharing: "automatic: holders earn by holding; paid in rounds based on how much and how long they hold; no staking",
    rewardAsset: state.rewardAsset,
    roundsPaid: state.roundsPaid,
    lastRoundAmount: state.currentRound?.lastRoundAmount ?? state.stream?.lastRoundAmount ?? 0n,
    // V1.6: include the part of the parked-release stream that has vested since the last syncRewards().
    waitingForNextRound: state.undistributed + state.uncollectedFeeRouter + (state.parkedStream?.vestedNotSynced ?? 0n),
    minRoundReward: state.minRoundReward,
    uncollectedFeeRouter: state.uncollectedFeeRouter,
    roundStart: state.currentRound?.roundStart ?? state.stream?.roundStart ?? 0n,
    earliestClose: state.currentRound?.earliestClose ?? state.stream?.earliestClose ?? 0n,
    currentRound: state.currentRound,
    roundWeight: state.roundWeight,
    failedPayout: state.failedPayout,
    totalEligibleSupply: state.totalEligibleSupply,
    eligibleBalance: state.eligibleBalance,
    accountExcluded: state.accountExcluded,
    pendingDividends: state.pendingDividends,
    totalDistributed: state.totalDistributed,
    totalReceived: state.totalReceived,
    totalClaimed: state.totalClaimed,
    undistributed: state.undistributed,
    /** V1.6 parked token-fee proceeds streaming into the rounds over 24 hours (null on pre-V1.6 pools). Amounts are decimal strings. */
    parkedReleaseStream: state.parkedStream
      ? {
          active: state.parkedStream.active,
          remaining: state.parkedStream.remaining,
          vestedNotSynced: state.parkedStream.vestedNotSynced,
          pendingNotification: state.parkedStream.pendingNotification,
          storedReserve: state.parkedStream.storedReserve,
          streamEnd: state.parkedStream.streamEnd,
          secondsRemaining: state.parkedStream.secondsRemaining,
          durationSeconds: state.parkedStream.duration,
        }
      : null,
  };
}

async function getPoolMarketStats(args: Args) {
  const pool = requireAddress(args, "pool");
  const includeRecentTrades = optionalBool(args, "includeRecentTrades") ?? false;
  const apiBaseUrl = process.env.OKPAD_MARKET_API_BASE || undefined;

  try {
    const stats = await getLivePoolMarketStats(pool, { apiBaseUrl });
    if (!includeRecentTrades) {
      return stats;
    }
    const recentTrades = await getLivePoolRecentTrades(pool, { apiBaseUrl });
    return {
      ...stats,
      recentTradesCount: recentTrades.length,
      recentTrades,
    };
  } catch (err) {
    if (err instanceof MarketDataError && err.code === "INVALID_ADDRESS") {
      throw new ToolInputError(err.message);
    }
    throw err;
  }
}

export async function callTool(name: string, rawArgs: unknown): Promise<unknown> {
  const args = asArgs(rawArgs);
  switch (name) {
    case "okpad_list_quotes":
      return listQuotes(args);
    case "okpad_get_protocol_state":
      return protocolState();
    case "okpad_get_token":
      return getToken(args);
    case "okpad_calculate_fee_split":
      return feeSplit(args);
    case "okpad_predict_dividend_pool":
      return predictDividendPool(args);
    case "okpad_build_launch_tx":
      return buildLaunchTx(args);
    case "okpad_build_dividend_tx":
      return buildDividendTx(args);
    case "okpad_v2_calculate_antisnipe_fee":
      return v2AntiSnipeFee(args);
    case "okpad_v2_validate_launch_config":
      return v2ValidateLaunchConfig(args);
    case "okpad_get_dividend_pool":
      return getDividendPool(args);
    case "okpad_get_pool_market_stats":
      return getPoolMarketStats(args);
    default:
      throw new ToolInputError(`Unknown tool: ${name}`);
  }
}

/** JSON.stringify replacer that renders bigints as decimal strings. */
export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}


