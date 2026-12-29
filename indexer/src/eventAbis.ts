/**
 * Event ABIs indexed from X Layer Mainnet.
 * Names and signatures were checked against abis/*.json (Foundry exports of the
 * deployed V1.3 contracts) and contracts/src/HolderDividendFactory.sol.
 *
 * Note: the factory emits QuoteConfigured(address indexed quote, bool allowed, ...)
 * when a quote asset is allowed or disallowed. There is no QuoteAllowed event.
 */
import { parseAbi } from "viem";

export const directLaunchFactoryEvents = parseAbi([
  "event TokenLaunched(address indexed token, address indexed creator, address indexed feeRecipient, address pool, uint256 positionId, uint256 startingMcOkb, string name, string symbol, string metadataURI)",
  "event QuotedLaunch(address indexed token, address indexed quote, uint256 startingMc, uint16 extraTaxBps)",
  "event QuoteConfigured(address indexed quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "event InitialBuy(address indexed token, address indexed buyer, uint256 okbIn, uint256 tokensOut)",
  "event InitialQuoteBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 tokensOut)",
  "event LaunchFeeUpdated(uint256 launchFeeOKB)",
  "event DividendFactorySet(address indexed dividendFactory)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
]);

export const feeRouterEvents = parseAbi([
  "event FeeRouted(address indexed token, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event QuoteFeeRouted(address indexed token, address indexed quote, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event CreatorFeesClaimed(address indexed recipient, uint256 amount)",
  "event CreatorQuoteFeesClaimed(address indexed recipient, address indexed quote, uint256 amount)",
  "event TreasuryFeesClaimed(address indexed treasury, uint256 amount)",
  "event TreasuryQuoteFeesClaimed(address indexed treasury, address indexed quote, uint256 amount)",
  "event BuybackAccumulated(uint256 amount, uint256 pendingBuybackOKB)",
  "event BuybackAndBurn(uint256 okbSpent, uint256 tokensBurned)",
  "event QuoteBuybackAndBurn(address indexed quote, uint256 quoteSpent, uint256 okbOut, uint256 tokensBurned)",
  "event BuybackExecutorUpdated(address indexed oldExecutor, address indexed newExecutor)",
  "event MainTokenLocked(address indexed token)",
  "event WiringLocked(address indexed factory, address indexed locker)",
  "event TaxRouterLocked(address indexed taxRouter)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
]);

export const lpLockerEvents = parseAbi([
  "event FactorySet(address indexed factory)",
  "event PositionLocked(address indexed token, uint256 indexed tokenId)",
  "event FeesCollected(address indexed token, uint256 indexed tokenId, uint256 wokbFees, uint256 tokenFees, uint256 tokenFeesSwappedToWokb, uint256 routedOkb)",
  "event QuoteFeesCollected(address indexed token, address indexed quote, uint256 quoteFees, uint256 tokenFees, uint256 routedQuote)",
  "event TokenFeesPending(address indexed token, uint256 amount)",
  "event PendingTokenFeesSwapped(address indexed token, address indexed quote, uint256 amountIn, uint256 quoteOut)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
]);

export const taxRouterEvents = parseAbi([
  "event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut)",
  "event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut)",
]);

export const holderDividendFactoryEvents = parseAbi([
  "event PoolDeployed(address indexed launchToken, address indexed pool, address indexed v3Pool, address rewardAsset)",
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
]);

export const EVENTS_BY_CONTRACT = {
  DirectLaunchFactory: directLaunchFactoryEvents,
  FeeRouter: feeRouterEvents,
  LpLocker: lpLockerEvents,
  TaxRouter: taxRouterEvents,
  HolderDividendFactory: holderDividendFactoryEvents,
} as const;

/**
 * Legacy HolderDividendFactory.PoolDeployed from the staking-era V1.3 deployment.
 * Kept so historical dividend pools stay indexed after the automatic-dividends upgrade.
 */
export const legacyHolderDividendFactoryEvents = parseAbi([
  "event PoolDeployed(address indexed launchToken, address indexed pool)",
]);
