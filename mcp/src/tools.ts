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
  encodeClaimAllDividends,
  encodeStakeDividendTokens,
  encodeSyncDividendRewards,
  encodeUnstakeDividendTokens,
  getProtocolSnapshot,
  holderDividendFactoryAbi,
  lpLockerAbi,
  previewPartnerFeeSplit,
  quoteByAddress,
  quoteCategory,
  type Address,
  type PartnerLaunchRequest,
  type QuoteCategory,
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
      "List the 32 verified X Layer Mainnet (196) quote pairs supported by OKPad, optionally filtered by category: native, stable, bluechip, or xstock.",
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
            "If true and Holder Dividends are enabled, skip live prediction; predictedDividendPool must then be supplied.",
        },
        predictedDividendPool: { ...addressSchema, description: "Optional precomputed dividend pool" },
      },
      required: ["name", "symbol", "creator"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "okpad_build_dividend_tx",
    description:
      "Build unsigned calldata for a HolderDividendPool action: stake, unstake, claimAll, or syncRewards. Provide the pool address, or a token address to resolve its pool. Never signs or sends.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["stake", "unstake", "claimAll", "syncRewards"] },
        pool: { ...addressSchema, description: "HolderDividendPool address" },
        token: { ...addressSchema, description: "Launch token address (pool resolved via HolderDividendFactory)" },
        amount: uintString("Token amount in wei (required for stake and unstake)"),
      },
      required: ["action"],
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
    return { snapshot, blockNumber, dividendDeployed: !!dividendCode && dividendCode !== "0x" };
  });
  const s = result.snapshot;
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
    holderDividendFactoryDeployed: result.dividendDeployed,
    tokenCount: s.tokenCount,
    allowedQuoteCount: s.allowedQuoteCount,
    launchFeeOKB: s.launchFeeOKB,
    totalFeesCollected: s.totalFeesCollected,
    pendingBuybackOKB: s.pendingBuybackOKB,
    treasuryFees: s.treasuryFees,
    mainToken: s.mainToken,
    mainTokenLocked: s.mainTokenLocked,
  };
}

async function getToken(args: Args) {
  const token = requireAddress(args, "token");
  const factory = XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;
  const { result, rpcUrl } = await withRpcFailover(async (client) => {
    const isLaunchToken = await client.readContract({
      address: factory,
      abi: directLaunchFactoryAbi,
      functionName: "isLaunchToken",
      args: [token],
    });
    if (!isLaunchToken) return { isLaunchToken, info: null, lockedPositionId: 0n, lpNftOwner: null, pool: null, deployedPool: null };
    const info = await client.readContract({
      address: factory,
      abi: directLaunchFactoryAbi,
      functionName: "getTokenInfo",
      args: [token],
    });
    const lockedPositionId = await client.readContract({
      address: XLAYER_MAINNET_ADDRESSES.LpLocker,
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
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      }),
      client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      }),
    ]);
    return { isLaunchToken, info, lockedPositionId, lpNftOwner, pool, deployedPool };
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
    result.lpNftOwner.toLowerCase() === XLAYER_MAINNET_ADDRESSES.LpLocker.toLowerCase();
  const dividendsEnabled =
    result.pool !== null && info.feeRecipient.toLowerCase() === result.pool.toLowerCase();
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    isLaunchToken: true,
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
    const [predictedPool, deployedPool] = await Promise.all([
      client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      }),
      client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      }),
    ]);
    return { predictedPool, deployedPool };
  });
  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl,
    holderDividendFactory: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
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
  if (offline && holderDividendsEnabled && !predictedDividendPool) {
    throw new ToolInputError("offline Holder Dividends launches require predictedDividendPool");
  }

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
  if (!["stake", "unstake", "claimAll", "syncRewards"].includes(action)) {
    throw new ToolInputError("action must be one of stake, unstake, claimAll, syncRewards");
  }
  let pool = optionalAddress(args, "pool");
  const token = optionalAddress(args, "token");
  let poolSource = "provided";
  if (!pool) {
    if (!token) throw new ToolInputError("provide pool or token");
    const resolved = await withRpcFailover(async (client) => {
      const deployed = await client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "poolOf",
        args: [token],
      });
      if (deployed !== ZERO_ADDRESS) return { pool: deployed, source: "deployed" };
      const predicted = await client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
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
  let amount: bigint | undefined;
  if (action === "stake" || action === "unstake") {
    if (args.amount === undefined) throw new ToolInputError(`amount is required for ${action}`);
    amount = parseUint(args.amount, "amount");
    if (amount === 0n) throw new ToolInputError("amount must be greater than 0");
    data = action === "stake" ? encodeStakeDividendTokens(amount) : encodeUnstakeDividendTokens(amount);
  } else {
    data = action === "claimAll" ? encodeClaimAllDividends() : encodeSyncDividendRewards();
  }

  return {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    action,
    pool,
    poolSource,
    token: token ?? null,
    amount: amount ?? null,
    tx: { to: pool, data, value: 0n, valueHex: "0x0", chainId: XLAYER_MAINNET_CHAIN_ID },
    approvalNote:
      action === "stake"
        ? "Approve the HolderDividendPool to spend the launch token before staking (ERC-20 approve)."
        : null,
  };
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
    default:
      throw new ToolInputError(`Unknown tool: ${name}`);
  }
}

/** JSON.stringify replacer that renders bigints as decimal strings. */
export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}
