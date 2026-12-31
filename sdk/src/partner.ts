import { encodeFunctionData, getAddress, isAddress, keccak256, toHex, type Hex, type PublicClient } from "viem";
import {
  XLAYER_MAINNET_ADDRESSES,
  XLAYER_MAINNET_CHAIN_ID,
  ZERO_ADDRESS,
  type Address,
} from "./addresses.js";
import { directLaunchFactoryAbi } from "./abis.js";
import { createOkpadPublicClient, type CallPayload } from "./client.js";
import { holderDividendFactoryAbi, resolveDividendFeeRecipient } from "./dividends.js";
import {
  LAUNCH_FEE_WEI,
  MAX_EXTRA_TAX_BPS,
  splitProtocolFee,
  validateLaunchParams,
} from "./math.js";
import { QUOTE_ASSETS, quoteByAddress, quoteBySymbol, type QuoteAsset } from "./quotes.js";

/** Minimal read ABI for DirectLaunchFactory.predictToken (CREATE2 pre-launch token prediction). */
export const predictTokenAbi = [
  {
    type: "function",
    name: "predictToken",
    stateMutability: "view",
    inputs: [
      { name: "creator", type: "address" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

/** Quote category used by partner filters and the OKPad Agent MCP server. */
export type QuoteCategory = "native" | "stable" | "bluechip" | "xstock" | "okpad";

/** "okpad" (other OKPad coins) is only listed once there is such a pair. */
export const QUOTE_CATEGORIES: readonly QuoteCategory[] = [
  "native",
  "stable",
  "bluechip",
  "xstock",
  ...(QUOTE_ASSETS.some((quote) => quote.kind === "coin") ? (["okpad"] as const) : []),
];

/** Tell people this before they launch or buy a coin that is paired with another OKPad coin. */
export function pairCoinNote(symbol: string): string {
  return `This coin is priced in ${symbol}. If ${symbol} falls, this coin's dollar value falls too.`;
}

const STABLE_SYMBOLS = new Set(["USDC", "USDG", "USDT0"]);
const BLUECHIP_SYMBOLS = new Set(["xBTC", "xETH", "xSOL"]);

/** Classifies a quote asset. Another OKPad coin is always "okpad", whatever its ticker says. */
export function quoteCategory(quote: QuoteAsset): QuoteCategory {
  if (quote.kind === "coin") return "okpad";
  if (quote.symbol === "OKB") return "native";
  if (STABLE_SYMBOLS.has(quote.symbol)) return "stable";
  if (BLUECHIP_SYMBOLS.has(quote.symbol)) return "bluechip";
  return "xstock";
}

/**
 * Launchpad-of-Launchpads partner configuration.
 * A partner (wallet, bot, app, or frontend) embeds OKPad launches under its own brand
 * while every launch still settles on the live X Layer Mainnet 196 OKPad contracts.
 */
export interface PartnerConfig {
  /** Stable partner identifier (1..64 chars: letters, digits, '.', '_' or '-'). */
  readonly partnerId: string;
  /** Human-readable partner name shown in partner frontends. */
  readonly displayName: string;
  /** Default quote (symbol or address). Defaults to OKB. Must be one of the 29 verified quotes. */
  readonly defaultQuote?: string;
  /** Optional allowlist filter (symbols or addresses). Every entry must be a verified quote. */
  readonly allowedQuotes?: readonly string[];
  /** Optional partner treasury that receives the 70% creator share when dividends are off. */
  readonly partnerTreasury?: Address;
  /** Optional explicit fee recipient (takes precedence over partnerTreasury when dividends are off). */
  readonly feeRecipient?: Address;
  /** Binary Holder Dividends default: true routes 100% of the 70% creator share to holders. */
  readonly defaultHolderDividends?: boolean;
}

export interface ResolvedPartnerConfig {
  readonly partnerId: string;
  readonly displayName: string;
  readonly defaultQuote: QuoteAsset;
  readonly allowedQuotes: readonly QuoteAsset[];
  readonly partnerTreasury: Address | null;
  readonly feeRecipient: Address | null;
  readonly defaultHolderDividends: boolean;
}

export interface PartnerLaunchRequest {
  readonly name: string;
  readonly symbol: string;
  readonly metadataURI?: string;
  /** Wallet that will send the launch transaction (msg.sender). Required to predict the dividend pool. */
  readonly creator: Address;
  /** Quote symbol or address. Defaults to the partner defaultQuote. */
  readonly quote?: string;
  /** Starting market-cap preset: 0 | 1 | 2. Defaults to 0. */
  readonly preset?: 0 | 1 | 2;
  /** CREATE2 salt. Defaults to a partner-scoped deterministic salt derived from partnerId, name and symbol. */
  readonly salt?: Hex;
  /** Optional immutable extra tax in bps (0..500). Defaults to 0. */
  readonly extraTaxBps?: number;
  /** Per-launch binary Holder Dividends override. Defaults to partner defaultHolderDividends. */
  readonly holderDividendsEnabled?: boolean;
  /** Per-launch creator fee recipient override (only used when Holder Dividends are off). */
  readonly feeRecipient?: Address;
  readonly minTokensOut?: bigint;
  /** Optional initial buy in native OKB wei (OKB quote only); added on top of the 0.01 OKB launch fee. */
  readonly initialOkbBuyWei?: bigint;
  /** Optional initial buy in ERC-20 quote units (non-OKB quotes; requires prior quote approval). */
  readonly quoteBuyAmount?: bigint;
  /** Pre-computed predicted launch token (skips the live predictToken call). */
  readonly predictedToken?: Address;
  /** Pre-computed predicted dividend pool (skips the live predictPool call). */
  readonly predictedDividendPool?: Address;
}

export type FeeRecipientSource =
  | "holder-dividend-pool"
  | "request"
  | "partner-fee-recipient"
  | "partner-treasury"
  | "creator";

export interface PartnerLaunchPlan {
  readonly partnerId: string;
  readonly partnerDisplayName: string;
  readonly chainId: typeof XLAYER_MAINNET_CHAIN_ID;
  readonly creator: Address;
  readonly name: string;
  readonly symbol: string;
  readonly metadataURI: string;
  readonly quote: {
    readonly symbol: string;
    readonly name: string;
    readonly address: Address;
    readonly decimals: number;
    readonly category: QuoteCategory;
  };
  readonly preset: 0 | 1 | 2;
  readonly startingMarketCap: {
    readonly preset: 0 | 1 | 2;
    readonly label: string;
    readonly amount: bigint;
    readonly amountFormatted: string;
  };
  readonly salt: Hex;
  readonly extraTaxBps: number;
  readonly holderDividendsEnabled: boolean;
  readonly feeRecipient: Address;
  readonly feeRecipientSource: FeeRecipientSource;
  readonly predictedToken: Address | null;
  readonly predictedDividendPool: Address | null;
  /** Binary split of the 70% creator share, in bps of total fees. */
  readonly creatorShareRouting: {
    readonly creatorWalletBps: 0 | 7000;
    readonly holderDividendBps: 0 | 7000;
    readonly treasuryBps: 1000;
    readonly buybackBps: 2000;
  };
  readonly launchFeeWei: bigint;
  readonly method: "launch" | "launchQuoted";
  /** Unsigned transaction payload ready for any wallet, bot, or partner frontend. */
  readonly tx: CallPayload & { readonly chainId: typeof XLAYER_MAINNET_CHAIN_ID; readonly valueHex: Hex };
  readonly notes: readonly string[];
}

/** Resolves CREATE2 predictions. Injectable so partners and tests can run fully offline. */
export interface DividendPredictionResolver {
  predictToken(creator: Address, name: string, symbol: string, salt: Hex): Promise<Address>;
  predictPool(launchToken: Address): Promise<Address>;
}

export interface PartnerLauncherOptions {
  readonly client?: PublicClient;
  readonly resolver?: DividendPredictionResolver;
  /**
   * HolderDividendFactory passed as feeRecipient for Holder Dividends launches (V1.3).
   * Defaults to XLAYER_MAINNET_ADDRESSES.HolderDividendFactory.
   */
  readonly dividendFactory?: Address;
}

const PARTNER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function resolveQuoteRef(ref: string, label: string): QuoteAsset {
  const trimmed = ref.trim();
  const found = trimmed.startsWith("0x") ? quoteByAddress(trimmed) : quoteBySymbol(trimmed);
  if (!found) {
    throw new Error(`${label} "${ref}" is not one of the 29 verified X Layer Mainnet 196 quote assets`);
  }
  return found;
}

function normalizeAddress(value: string, label: string): Address {
  if (!isAddress(value, { strict: false })) {
    throw new Error(`${label} must be a valid EVM address`);
  }
  const checksummed = getAddress(value);
  if (checksummed === ZERO_ADDRESS) {
    throw new Error(`${label} must not be the zero address`);
  }
  return checksummed;
}

/** Validates a partner config against the 29 verified X Layer quote pairs. Throws on any violation. */
export function validatePartnerConfig(config: PartnerConfig): ResolvedPartnerConfig {
  if (!config || typeof config !== "object") throw new Error("partner config is required");
  if (typeof config.partnerId !== "string" || !PARTNER_ID_RE.test(config.partnerId)) {
    throw new Error("partnerId must be 1..64 chars of letters, digits, '.', '_' or '-'");
  }
  if (typeof config.displayName !== "string" || config.displayName.trim().length === 0) {
    throw new Error("displayName must be a non-empty string");
  }
  if (config.defaultHolderDividends !== undefined && typeof config.defaultHolderDividends !== "boolean") {
    throw new Error("defaultHolderDividends must be a boolean (Holder Dividends are all-or-nothing)");
  }

  const defaultQuote = resolveQuoteRef(config.defaultQuote ?? "OKB", "defaultQuote");

  let allowedQuotes: QuoteAsset[];
  if (config.allowedQuotes === undefined) {
    allowedQuotes = [...QUOTE_ASSETS];
  } else {
    if (!Array.isArray(config.allowedQuotes) || config.allowedQuotes.length === 0) {
      throw new Error("allowedQuotes must be a non-empty array when provided");
    }
    const seen = new Set<string>();
    allowedQuotes = [];
    for (const ref of config.allowedQuotes) {
      const q = resolveQuoteRef(String(ref), "allowedQuotes entry");
      const key = q.address.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        allowedQuotes.push(q);
      }
    }
    if (!seen.has(defaultQuote.address.toLowerCase())) {
      throw new Error(`defaultQuote ${defaultQuote.symbol} is not in the partner allowedQuotes filter`);
    }
  }

  return {
    partnerId: config.partnerId,
    displayName: config.displayName.trim(),
    defaultQuote,
    allowedQuotes,
    partnerTreasury: config.partnerTreasury ? normalizeAddress(config.partnerTreasury, "partnerTreasury") : null,
    feeRecipient: config.feeRecipient ? normalizeAddress(config.feeRecipient, "feeRecipient") : null,
    defaultHolderDividends: config.defaultHolderDividends ?? false,
  };
}

/** Live X Layer Mainnet 196 resolver using DirectLaunchFactory.predictToken and HolderDividendFactory.predictPool. */
export function createLiveDividendResolver(client: PublicClient = createOkpadPublicClient()): DividendPredictionResolver {
  return {
    async predictToken(creator, name, symbol, salt) {
      return client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
        abi: predictTokenAbi,
        functionName: "predictToken",
        args: [creator, name, symbol, salt],
      });
    },
    async predictPool(launchToken) {
      return client.readContract({
        address: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [launchToken],
      });
    },
  };
}

/** Deterministic partner-scoped salt so retries reuse the same predicted token and dividend pool. */
export function derivePartnerSalt(partnerId: string, creator: Address, name: string, symbol: string): Hex {
  return keccak256(toHex(`okpad-partner:${partnerId}:${creator.toLowerCase()}:${name}:${symbol}`));
}

function formatUnits(amount: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole.toString();
}

export interface PartnerLauncher {
  readonly config: ResolvedPartnerConfig;
  /** Quotes this partner may launch against (verified subset of the 29 X Layer quote pairs). */
  listQuotes(category?: QuoteCategory): readonly QuoteAsset[];
  /** Builds a full structured, unsigned launch plan. */
  buildLaunchPlan(request: PartnerLaunchRequest): Promise<PartnerLaunchPlan>;
}

/**
 * Creates a validated Launchpad-of-Launchpads partner launcher.
 * Enforces verified-quote validation, the 0.01 OKB launch fee, tax caps (<= 500 bps),
 * and the binary Holder Dividends rule (100% of the 70% creator share to holders or 0%).
 */
export function createPartnerLauncher(config: PartnerConfig, options: PartnerLauncherOptions = {}): PartnerLauncher {
  const resolved = validatePartnerConfig(config);
  let resolver = options.resolver;

  const getResolver = (): DividendPredictionResolver => {
    if (!resolver) resolver = createLiveDividendResolver(options.client ?? createOkpadPublicClient());
    return resolver;
  };

  return {
    config: resolved,

    listQuotes(category) {
      if (category !== undefined && !QUOTE_CATEGORIES.includes(category)) {
        throw new Error(`category must be one of ${QUOTE_CATEGORIES.join(", ")}`);
      }
      return category === undefined
        ? resolved.allowedQuotes
        : resolved.allowedQuotes.filter((q) => quoteCategory(q) === category);
    },

    async buildLaunchPlan(request) {
      if (!request || typeof request !== "object") throw new Error("launch request is required");
      const creator = normalizeAddress(request.creator, "creator");
      const metadataURI = request.metadataURI ?? "";
      const preset = request.preset ?? 0;
      const extraTaxBps = request.extraTaxBps ?? 0;

      const quote = request.quote === undefined ? resolved.defaultQuote : resolveQuoteRef(request.quote, "quote");
      if (!resolved.allowedQuotes.some((q) => q.address.toLowerCase() === quote.address.toLowerCase())) {
        throw new Error(`quote ${quote.symbol} is not enabled for partner ${resolved.partnerId}`);
      }

      const check = validateLaunchParams({
        name: request.name,
        symbol: request.symbol,
        metadataURI,
        preset,
        quote: quote.address,
        extraTaxBps,
      });
      if (!check.ok) throw new Error(`Invalid launch params: ${check.errors.join("; ")}`);
      if (extraTaxBps > MAX_EXTRA_TAX_BPS) {
        throw new Error(`extraTaxBps must be <= ${MAX_EXTRA_TAX_BPS}`);
      }

      if (request.salt !== undefined && !BYTES32_RE.test(request.salt)) {
        throw new Error("salt must be a 0x-prefixed 32-byte hex string");
      }
      const salt = request.salt ?? derivePartnerSalt(resolved.partnerId, creator, request.name, request.symbol);

      const holderDividendsEnabled = request.holderDividendsEnabled ?? resolved.defaultHolderDividends;
      if (typeof holderDividendsEnabled !== "boolean") {
        throw new Error("holderDividendsEnabled must be a boolean (Holder Dividends are all-or-nothing)");
      }

      const isWokb = quote.address.toLowerCase() === XLAYER_MAINNET_ADDRESSES.WOKB.toLowerCase();
      const initialOkbBuy = request.initialOkbBuyWei ?? 0n;
      const quoteBuyAmount = request.quoteBuyAmount ?? 0n;
      const minTokensOut = request.minTokensOut ?? 0n;
      if (initialOkbBuy < 0n || quoteBuyAmount < 0n || minTokensOut < 0n) {
        throw new Error("buy amounts and minTokensOut must be non-negative");
      }
      if (!isWokb && initialOkbBuy > 0n) {
        throw new Error("initialOkbBuyWei must be 0 when launching against a non-OKB quote; use quoteBuyAmount instead");
      }
      if (isWokb && quoteBuyAmount > 0n) {
        throw new Error("quoteBuyAmount must be 0 for OKB quotes; use initialOkbBuyWei instead");
      }

      const notes: string[] = [];
      if (quote.kind === "coin") notes.push(pairCoinNote(quote.symbol));
      let predictedToken: Address | null = request.predictedToken
        ? normalizeAddress(request.predictedToken, "predictedToken")
        : null;
      let predictedDividendPool: Address | null = request.predictedDividendPool
        ? normalizeAddress(request.predictedDividendPool, "predictedDividendPool")
        : null;

      let feeRecipient: Address;
      let feeRecipientSource: FeeRecipientSource;

      if (holderDividendsEnabled) {
        if (request.feeRecipient !== undefined) {
          throw new Error(
            "feeRecipient cannot be overridden when Holder Dividends are enabled: 100% of the 70% creator share must go to the HolderDividendPool",
          );
        }
        if (!predictedDividendPool) {
          // Predictions are informational on V1.3 (the feeRecipient is the dividend factory),
          // so an unavailable resolver leaves them null instead of blocking the launch plan.
          try {
            if (!predictedToken) {
              predictedToken = await getResolver().predictToken(creator, request.name, request.symbol, salt);
            }
            predictedDividendPool = await getResolver().predictPool(predictedToken);
          } catch {
            predictedDividendPool = null;
          }
        }
        const mode = resolveDividendFeeRecipient({
          holderDividendsEnabled: true,
          creatorFeeRecipient: creator,
          predictedDividendPool: predictedDividendPool ?? ZERO_ADDRESS,
          dividendFactory: options.dividendFactory,
        });
        feeRecipient = mode.feeRecipient;
        feeRecipientSource = "holder-dividend-pool";
        notes.push(
          "Holder Dividends enabled: feeRecipient is the HolderDividendFactory, so DirectLaunchFactory deploys and attaches the token's HolderDividendPool in the launch transaction.",
          "100% of the 70% creator share routes to that HolderDividendPool; no separate deployPool call is needed.",
          "predictedToken assumes the creator's creatorNonce is unchanged between prediction and execution.",
        );
      } else {
        let creatorRecipient: Address;
        if (request.feeRecipient !== undefined) {
          creatorRecipient = normalizeAddress(request.feeRecipient, "feeRecipient");
          feeRecipientSource = "request";
        } else if (resolved.feeRecipient) {
          creatorRecipient = resolved.feeRecipient;
          feeRecipientSource = "partner-fee-recipient";
        } else if (resolved.partnerTreasury) {
          creatorRecipient = resolved.partnerTreasury;
          feeRecipientSource = "partner-treasury";
        } else {
          creatorRecipient = creator;
          feeRecipientSource = "creator";
        }
        const mode = resolveDividendFeeRecipient({
          holderDividendsEnabled: false,
          creatorFeeRecipient: creatorRecipient,
          predictedDividendPool: predictedDividendPool ?? ZERO_ADDRESS,
        });
        feeRecipient = mode.feeRecipient;
      }

      const useLegacyLaunch = isWokb && extraTaxBps === 0 && quoteBuyAmount === 0n;
      const data = useLegacyLaunch
        ? encodeFunctionData({
            abi: directLaunchFactoryAbi,
            functionName: "launch",
            args: [request.name, request.symbol, metadataURI, feeRecipient, preset, salt, minTokensOut],
          })
        : encodeFunctionData({
            abi: directLaunchFactoryAbi,
            functionName: "launchQuoted",
            args: [
              request.name,
              request.symbol,
              metadataURI,
              feeRecipient,
              preset,
              salt,
              minTokensOut,
              quote.address,
              extraTaxBps,
              quoteBuyAmount,
            ],
          });

      const value = LAUNCH_FEE_WEI + (isWokb ? initialOkbBuy : 0n);
      const presetRow = quote.presets[preset as 0 | 1 | 2];

      return {
        partnerId: resolved.partnerId,
        partnerDisplayName: resolved.displayName,
        chainId: XLAYER_MAINNET_CHAIN_ID,
        creator,
        name: request.name,
        symbol: request.symbol,
        metadataURI,
        quote: {
          symbol: quote.symbol,
          name: quote.name,
          address: quote.address,
          decimals: quote.decimals,
          category: quoteCategory(quote),
        },
        preset: preset as 0 | 1 | 2,
        startingMarketCap: {
          preset: presetRow.id,
          label: presetRow.label,
          amount: presetRow.amount,
          amountFormatted: formatUnits(presetRow.amount, quote.decimals),
        },
        salt,
        extraTaxBps,
        holderDividendsEnabled,
        feeRecipient,
        feeRecipientSource,
        predictedToken,
        predictedDividendPool,
        creatorShareRouting: {
          creatorWalletBps: holderDividendsEnabled ? 0 : 7000,
          holderDividendBps: holderDividendsEnabled ? 7000 : 0,
          treasuryBps: 1000,
          buybackBps: 2000,
        },
        launchFeeWei: LAUNCH_FEE_WEI,
        method: useLegacyLaunch ? "launch" : "launchQuoted",
        tx: {
          to: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
          data,
          value,
          chainId: XLAYER_MAINNET_CHAIN_ID,
          valueHex: toHex(value),
        },
        notes,
      };
    },
  };
}

/**
 * Builds a full structured partner launch plan from a partner config and a launch request.
 * Equivalent to createPartnerLauncher(config, options).buildLaunchPlan(request).
 */
export async function buildPartnerLaunchPlan(
  config: PartnerConfig,
  request: PartnerLaunchRequest,
  options: PartnerLauncherOptions = {},
): Promise<PartnerLaunchPlan> {
  return createPartnerLauncher(config, options).buildLaunchPlan(request);
}

/** Exact 70/10/20 protocol fee split preview (wei-exact, dust accrues to the creator share). */
export function previewPartnerFeeSplit(totalFeeWei: bigint, holderDividendsEnabled: boolean) {
  const split = splitProtocolFee(totalFeeWei);
  return {
    totalFeeWei: split.total,
    creatorShareWei: split.creatorShare,
    treasuryShareWei: split.treasuryShare,
    buybackShareWei: split.buybackShare,
    creatorWalletWei: holderDividendsEnabled ? 0n : split.creatorShare,
    holderDividendsWei: holderDividendsEnabled ? split.creatorShare : 0n,
    holderDividendsEnabled,
  };
}
