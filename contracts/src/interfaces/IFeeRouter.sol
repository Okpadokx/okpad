// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IFeeRouter
/// @notice External surface of the OKPad FeeRouter on X Layer Mainnet (196).
/// @dev `routeFee`, `routeFeeToken`, `mainToken`, `mainTokenLocked`, and `platformTreasury`
///      are the calls used by LpLocker, TaxRouter, and DirectLaunchFactory.
interface IFeeRouter {
    function routeFee(address token, address feeRecipient) external payable;

    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external;

    function mainToken() external view returns (address);

    function mainTokenLocked() external view returns (bool);

    function platformTreasury() external view returns (address);

    function v3Factory() external view returns (address);

    function BURN_ADDRESS() external view returns (address);

    function CREATOR_BPS() external view returns (uint256);

    function TREASURY_BPS() external view returns (uint256);

    function BUYBACK_BPS() external view returns (uint256);

    function BPS_DENOMINATOR() external view returns (uint256);

    function DEFAULT_ORACLE_CARDINALITY() external view returns (uint16);

    function TARGET_ORACLE_CARDINALITY() external view returns (uint16);

    function SHORT_TWAP_WINDOW() external view returns (uint32);

    function MIN_ROUTE_DEVIATION_BPS_BOUND() external view returns (uint16);

    function QUOTE_ROUTE_DELAY() external view returns (uint64);

    function quoteRoutesLocked() external view returns (bool);

    function quoteRoutePaused(address quote) external view returns (bool);

    function factory() external view returns (address);

    function locker() external view returns (address);

    function taxRouter() external view returns (address);

    function wiringLocked() external view returns (bool);

    function taxRouterLocked() external view returns (bool);

    function creatorFees(address recipient) external view returns (uint256);

    function treasuryFees() external view returns (uint256);

    function creatorFeesQuote(address recipient, address quote) external view returns (uint256);

    function treasuryFeesQuote(address quote) external view returns (uint256);

    function pendingBuybackOKB() external view returns (uint256);

    function pendingBuybackQuote(address quote) external view returns (uint256);

    function totalFeesCollected() external view returns (uint256);

    function totalOkbSpentOnBuybacks() external view returns (uint256);

    function totalMainTokenBurned() external view returns (uint256);

    function totalBuybackCallerRewardsPaid() external view returns (uint256);

    function totalQuoteOkbConverted() external view returns (uint256);

    function buybackCooldown() external view returns (uint32);

    function buybackPacingWindow() external view returns (uint32);

    function minBuybackOkb() external view returns (uint256);

    function maxBuybackOkb() external view returns (uint256);

    function buybackCallerReward() external view returns (uint256);

    function buybackCallerRewardMaxBps() external view returns (uint16);

    function buybackTwapWindow() external view returns (uint32);

    function buybackMinTwapWindow() external view returns (uint32);

    function buybackMaxDeviationBps() external view returns (uint16);

    function lastBuybackTime() external view returns (uint64);

    function buybackEpochStart() external view returns (uint64);

    function buybackEpochBudget() external view returns (uint256);

    function quoteConversionRoutes(address quote)
        external
        view
        returns (
            address intermediate,
            uint24 poolFee,
            uint24 secondPoolFee,
            uint16 maxDeviationBps,
            uint64 lastConvertTime,
            uint256 minQuoteAmount,
            uint256 maxQuoteAmount
        );

    function nextBuybackAmount() external view returns (uint256);

    function canPokeBuyback() external view returns (bool ready, uint256 clipAmount, uint256 nextEligibleTime);

    function setWiring(address factory_, address locker_) external;

    function setTaxRouter(address taxRouter_) external;

    function setAndLockMainToken(address _mainToken) external;

    function growMainPoolOracle(uint16 targetCardinality) external;

    function setBuybackSchedule(
        uint32 cooldown_,
        uint32 pacingWindow_,
        uint256 minBuybackOkb_,
        uint256 maxBuybackOkb_
    ) external;

    function setBuybackCallerReward(uint256 callerRewardOkb_, uint16 callerRewardMaxBps_) external;

    function setBuybackPriceGuard(uint32 twapWindow_, uint32 minTwapWindow_, uint16 maxDeviationBps_) external;

    function setQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external;

    function lockQuoteConversionRoutes() external;

    function setQuoteRoutePaused(address quote, bool paused) external;

    function proposeQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external;

    function executeQuoteConversionRoute(address quote) external;

    function cancelQuoteConversionRoute(address quote) external;

    function claimCreatorFees() external;

    function claimCreatorFeesQuote(address quote) external;

    function claimTreasuryFees() external;

    function claimTreasuryFeesQuote(address quote) external;

    function pokeBuyback() external returns (uint256 okbSpent, uint256 tokensBurned, uint256 callerReward);

    function convertQuoteToBuyback(address quote)
        external
        returns (uint256 quoteSpent, uint256 okbAdded, uint256 callerReward);

    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare);
}
