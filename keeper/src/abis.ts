/** Minimal ABIs used by the keeper (V1.6 contracts, synced with auto-buyback bbc6559). */
import { parseAbi } from "viem";

export const factoryAbi = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function tokenAt(uint256 index) view returns (address)",
  "function feeRecipientOf(address token) view returns (address)",
  "function quoteOf(address token) view returns (address)",
  "function allowedQuoteCount() view returns (uint256)",
  "function allowedQuotes(uint256 index) view returns (address)",
  "function isLaunchToken(address token) view returns (bool)",
  "function quoteConfig(address quote) view returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "function dividendFactory() view returns (address)",
  "function wokb() view returns (address)",
  "function getTokenInfo(address token) view returns ((address token, address creator, address feeRecipient, string name, string symbol, string metadataURI, uint256 createdAt, address pool, uint256 positionId, uint256 startingMcOkb, bool tokenIsToken0, address quote, uint256 startingMc, uint16 extraTaxBps, uint8 quoteDecimals))",
]);

export const dividendFactoryAbi = parseAbi([
  "function poolOf(address launchToken) view returns (address)",
  "function predictPool(address launchToken) view returns (address)",
  "function poolCount() view returns (uint256)",
  "function poolAt(uint256 index) view returns (address)",
  "event PoolDeployed(address indexed launchToken, address indexed pool, address indexed v3Pool, address rewardAsset)",
]);

export const lpLockerAbi = parseAbi([
  "function collectFeesForToken(address token) returns (uint256 routedOkb)",
  "function positionOf(address token) view returns (uint256)",
  "function pendingTokenFees(address token) view returns (uint256)",
  "error NothingToCollect()",
  "error UnknownToken()",
]);

export const feeRouterAbi = parseAbi([
  "function creatorFees(address recipient) view returns (uint256)",
  "function creatorFeesQuote(address recipient, address quote) view returns (uint256)",
  "function treasuryFees() view returns (uint256)",
  "function treasuryFeesQuote(address quote) view returns (uint256)",
  "function claimTreasuryFees()",
  "function claimTreasuryFeesQuote(address quote)",
  "function mainToken() view returns (address)",
  "function TARGET_ORACLE_CARDINALITY() view returns (uint16)",
  "function DEFAULT_ORACLE_CARDINALITY() view returns (uint16)",
  "function pendingBuybackOKB() view returns (uint256)",
  "function pendingBuybackQuote(address quote) view returns (uint256)",
  "function canPokeBuyback() view returns (bool ready, uint256 clipAmount, uint256 nextEligibleTime)",
  "function nextBuybackAmount() view returns (uint256)",
  "function buybackCallerReward() view returns (uint256)",
  "function quoteConversionRoutes(address quote) view returns (address intermediate, uint24 poolFee, uint24 secondPoolFee, uint16 maxDeviationBps, uint64 lastConvertTime, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function growMainPoolOracle(uint16 targetCardinality)",
  "function pokeBuyback() returns (uint256 okbSpent, uint256 tokensBurned, uint256 callerReward)",
  "function convertQuoteToBuyback(address quote) returns (uint256 quoteSpent, uint256 okbAdded, uint256 callerReward)",
  "error NothingToClaim()",
  "error MainTokenNotLocked()",
  "error CooldownNotElapsed()",
  "error BelowBuybackThreshold()",
  "error PartialFillTooSmall()",
  "error TwapUnavailable()",
  "error PriceOutOfRange()",
  "error QuoteRouteNotConfigured()",
  "error Slippage()",
  "error NoRoute()",
]);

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

export const v3PoolOracleAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
