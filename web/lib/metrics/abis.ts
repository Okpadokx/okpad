import { parseAbi } from "viem";

export const metricsMulticall3Abi = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
]);

export const metricsFactoryAbi = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function tokenAt(uint256 index) view returns (address)",
  "function launchFeeOKB() view returns (uint256)",
  "function allowedQuoteCount() view returns (uint256)",
  "function allowedQuotes(uint256 index) view returns (address)",
  "function wokb() view returns (address)",
  "function dividendFactory() view returns (address)",
  "function getTokenInfo(address token) view returns ((address token, address creator, address feeRecipient, string name, string symbol, string metadataURI, uint256 createdAt, address pool, uint256 positionId, uint256 startingMcOkb, bool tokenIsToken0, address quote, uint256 startingMc, uint16 extraTaxBps, uint8 quoteDecimals))",
  "event LaunchFeeUpdated(uint256 launchFeeOKB)",
]);

export const metricsFeeRouterAbi = parseAbi([
  "function mainToken() view returns (address)",
  "function mainTokenLocked() view returns (bool)",
  "function platformTreasury() view returns (address)",
  "function pendingBuybackOKB() view returns (uint256)",
  "function pendingBuybackQuote(address quote) view returns (uint256)",
  "function totalFeesCollected() view returns (uint256)",
  "function totalCreatorFeesAccrued() view returns (uint256)",
  "function totalTreasuryFeesAccrued() view returns (uint256)",
  "function totalOkbSpentOnBuybacks() view returns (uint256)",
  "function totalMainTokenBurned() view returns (uint256)",
  "function treasuryFees() view returns (uint256)",
  "function treasuryFeesQuote(address quote) view returns (uint256)",
  "function CREATOR_BPS() view returns (uint256)",
  "function TREASURY_BPS() view returns (uint256)",
  "function BUYBACK_BPS() view returns (uint256)",
  "function POOL_FEE() view returns (uint24)",
  "event FeeRouted(address indexed token, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event QuoteFeeRouted(address indexed token, address indexed quote, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event BuybackAndBurn(uint256 okbSpent, uint256 tokensBurned)",
  "event QuoteBuybackAndBurn(address indexed quote, uint256 quoteSpent, uint256 okbOut, uint256 tokensBurned)",
]);

export const metricsLpLockerAbi = parseAbi([
  "function totalWokbFeesCollected() view returns (uint256)",
  "function totalTokenFeesCollected() view returns (uint256)",
  "function totalTokenFeesSwapped() view returns (uint256)",
  "event FeesCollected(address indexed token, uint256 indexed tokenId, uint256 wokbFees, uint256 tokenFees, uint256 tokenFeesSwappedToWokb, uint256 routedOkb)",
  "event QuoteFeesCollected(address indexed token, address indexed quote, uint256 quoteFees, uint256 tokenFees, uint256 routedQuote)",
]);

export const metricsTaxRouterAbi = parseAbi([
  "event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut)",
  "event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut)",
]);

export const metricsDividendFactoryAbi = parseAbi([
  "function poolOf(address launchToken) view returns (address)",
  "function predictPool(address launchToken) view returns (address)",
  "function poolCount() view returns (uint256)",
  "function poolAt(uint256 index) view returns (address)",
  "event PoolDeployed(address indexed launchToken, address indexed pool, address indexed v3Pool, address rewardAsset)",
]);

/**
 * Aligned with HolderDividendPool.sol (automatic time-weighted rounds, no staking)
 * while retaining ABI-compatible streamInfo() reads.
 */
export const metricsDividendPoolAbi = parseAbi([
  "function launchToken() view returns (address)",
  "function rewardAsset() view returns (address)",
  "function v3Pool() view returns (address)",
  "function totalEligibleSupply() view returns (uint256)",
  "function currentRound() view returns (uint256)",
  "function roundCount() view returns (uint256)",
  "function totalReceived() view returns (uint256)",
  "function totalClaimed() view returns (uint256)",
  "function undistributed() view returns (uint256)",
  "function lastRoundDistributed() view returns (uint256)",
  "function streamInfo() view returns (address asset, uint256 accRewardPerShare, uint256 streamTotal, uint256 streamDistributed, uint64 streamStart, uint64 periodFinish, uint256 undistributed, uint256 totalReceived, uint256 totalClaimed, uint256 eligibleSupply)",
  "function currentRoundInfo() view returns (uint256 roundId, uint64 roundStart, uint64 earliestClose, uint256 liveTotalWeight, uint256 waitingRewards, uint256 lastRoundAmount, uint64 lastClosedAt)",
  "function roundInfo(uint256 roundId) view returns (uint256 rewardPerWeight, uint256 accAtEnd, uint64 startTime, uint64 endTime, uint256 totalWeight, uint256 distributed)",
  "event RewardsSynced(address indexed rewardAsset, uint256 newlyArrived, uint256 streamedNow, uint256 undistributed)",
  "event RewardStreamUpdated(address indexed rewardAsset, uint256 streamTotal, uint256 rewardRate, uint64 streamStart, uint64 periodFinish)",
  "event RewardsClaimed(address indexed user, address indexed rewardAsset, uint256 amount, address indexed caller)",
  "event PayoutFailed(address indexed user, address indexed rewardAsset, uint256 amount)",
  "event ExpiredPayoutReclaimed(address indexed user, address indexed rewardAsset, uint256 amount)",
]);

export const metricsV3PoolAbi = parseAbi([
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
]);

export const metricsErc20Abi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
]);
