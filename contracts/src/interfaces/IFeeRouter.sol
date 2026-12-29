// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IFeeRouter
/// @notice External surface of the OKPad FeeRouter on X Layer Mainnet (196).
/// @dev `routeFee`, `routeFeeToken`, `mainToken`, `mainTokenLocked`, and `platformTreasury`
///      are the calls used by LpLocker, TaxRouter, and DirectLaunchFactory.
interface IFeeRouter {
    /// @notice Records a native OKB fee sent with the call and splits it: 10% treasury, 20% buyback, and the rest
    ///         (about 70%) to `feeRecipient`.
    /// @dev Only the wired LpLocker or TaxRouter can call.
    /// @param token Launch token the fee came from.
    /// @param feeRecipient Fee recipient recorded for `token` in the factory.
    /// @dev Reverts with `OnlyFeeSource` if the caller is not the locker or TaxRouter, `ZeroFee` if no OKB is sent,
    ///      `UnknownToken` if wiring is incomplete or `token` is not a launch token, and `RecipientMismatch` if
    ///      `feeRecipient` is zero or not the token's recorded fee recipient.
    function routeFee(address token, address feeRecipient) external payable;

    /// @notice Pulls an ERC-20 quote fee from the caller and splits it: 10% treasury, 20% buyback, and the rest
    ///         (about 70%) to `feeRecipient`, all in the quote token.
    /// @dev Only the wired LpLocker or TaxRouter can call. The caller must approve this contract for `amount`.
    /// @param token Launch token the fee came from.
    /// @param feeRecipient Fee recipient recorded for `token` in the factory.
    /// @param quote Quote token of `token`. Must not be WOKB or zero.
    /// @param amount Fee amount to pull and split.
    /// @dev Reverts with `OnlyFeeSource` if the caller is not the locker or TaxRouter, `ZeroFee` if `amount` is zero,
    ///      `QuoteMismatch` if `quote` is zero, WOKB, or not the token's quote, `UnknownToken` if wiring is
    ///      incomplete or `token` is not a launch token, and `RecipientMismatch` if `feeRecipient` is wrong.
    ///      Also reverts if pulling the quote token fails.
    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external;

    /// @notice Main token that buybacks buy and burn, or zero until `setAndLockMainToken` is called.
    /// @dev Anyone can call. Never reverts.
    function mainToken() external view returns (address);

    /// @notice Whether the main token has been set. Once true, it can never change.
    /// @dev Anyone can call. Never reverts.
    function mainTokenLocked() external view returns (bool);

    /// @notice Immutable address that receives the 10% treasury share.
    /// @dev Anyone can call. Never reverts.
    function platformTreasury() external view returns (address);

    /// @notice Uniswap V3 factory used to find pools.
    /// @dev Anyone can call. Never reverts.
    function v3Factory() external view returns (address);

    /// @notice Address bought-back main tokens are sent to, 0x...dEaD.
    /// @dev Anyone can call. Never reverts.
    function BURN_ADDRESS() external view returns (address);

    /// @notice Creator share of each fee, 7,000 bps (70%).
    /// @dev Anyone can call. Never reverts.
    function CREATOR_BPS() external view returns (uint256);

    /// @notice Treasury share of each fee, 1,000 bps (10%).
    /// @dev Anyone can call. Never reverts.
    function TREASURY_BPS() external view returns (uint256);

    /// @notice Buyback share of each fee, 2,000 bps (20%).
    /// @dev Anyone can call. Never reverts.
    function BUYBACK_BPS() external view returns (uint256);

    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    function BPS_DENOMINATOR() external view returns (uint256);

    /// @notice Observation slots requested for oracle pools during setup, 600.
    /// @dev Anyone can call. Never reverts.
    function DEFAULT_ORACLE_CARDINALITY() external view returns (uint16);

    /// @notice Observation slots that cover the full 30-minute TWAP, 2,000.
    /// @dev Anyone can call. Never reverts.
    function TARGET_ORACLE_CARDINALITY() external view returns (uint16);

    /// @notice Short TWAP window in seconds, 180, compared with the main TWAP for buyback price checks.
    /// @dev Anyone can call. Never reverts.
    function SHORT_TWAP_WINDOW() external view returns (uint32);

    /// @notice Lowest allowed price deviation for a quote conversion route, 25 bps.
    /// @dev Anyone can call. Never reverts.
    function MIN_ROUTE_DEVIATION_BPS_BOUND() external view returns (uint16);

    /// @notice Delay between proposing and executing a new quote conversion route after routes are locked, 48 hours.
    /// @dev Anyone can call. Never reverts.
    function QUOTE_ROUTE_DELAY() external view returns (uint64);

    /// @notice Whether quote conversion routes are locked. After this, configured route pools cannot change.
    /// @dev Anyone can call. Never reverts.
    function quoteRoutesLocked() external view returns (bool);

    /// @notice Whether conversion of a quote token's buyback reserve is paused.
    /// @dev Anyone can call. Never reverts.
    function quoteRoutePaused(address quote) external view returns (bool);

    /// @notice DirectLaunchFactory wired to this router.
    /// @dev Anyone can call. Never reverts.
    function factory() external view returns (address);

    /// @notice LpLocker wired to this router and allowed to route fees.
    /// @dev Anyone can call. Never reverts.
    function locker() external view returns (address);

    /// @notice TaxRouter allowed to route fees, or zero until set.
    /// @dev Anyone can call. Never reverts.
    function taxRouter() external view returns (address);

    /// @notice Whether the factory and locker have been wired. Once true, they can never change.
    /// @dev Anyone can call. Never reverts.
    function wiringLocked() external view returns (bool);

    /// @notice Whether the TaxRouter has been wired. Once true, it can never change.
    /// @dev Anyone can call. Never reverts.
    function taxRouterLocked() external view returns (bool);

    /// @notice Native OKB creator fees a fee recipient can claim.
    /// @dev Anyone can call. Never reverts.
    function creatorFees(address recipient) external view returns (uint256);

    /// @notice Native OKB treasury fees waiting to be sent to the platform treasury.
    /// @dev Anyone can call. Never reverts.
    function treasuryFees() external view returns (uint256);

    /// @notice ERC-20 quote creator fees a fee recipient can claim in a quote token.
    /// @dev Anyone can call. Never reverts.
    function creatorFeesQuote(address recipient, address quote) external view returns (uint256);

    /// @notice ERC-20 quote treasury fees waiting to be sent to the platform treasury.
    /// @dev Anyone can call. Never reverts.
    function treasuryFeesQuote(address quote) external view returns (uint256);

    /// @notice Native OKB buyback reserve waiting to be spent on buybacks.
    /// @dev Anyone can call. Never reverts.
    function pendingBuybackOKB() external view returns (uint256);

    /// @notice ERC-20 quote buyback reserve waiting to be converted to OKB.
    /// @dev Anyone can call. Never reverts.
    function pendingBuybackQuote(address quote) external view returns (uint256);

    /// @notice Total native OKB fees routed through this contract.
    /// @dev Anyone can call. Never reverts.
    function totalFeesCollected() external view returns (uint256);

    /// @notice Total OKB spent buying back the main token.
    /// @dev Anyone can call. Never reverts.
    function totalOkbSpentOnBuybacks() external view returns (uint256);

    /// @notice Total main tokens bought and sent to the burn address.
    /// @dev Anyone can call. Never reverts.
    function totalMainTokenBurned() external view returns (uint256);

    /// @notice Total OKB paid to callers of buybacks and quote conversions.
    /// @dev Anyone can call. Never reverts.
    function totalBuybackCallerRewardsPaid() external view returns (uint256);

    /// @notice Total OKB received from converting quote buyback reserves.
    /// @dev Anyone can call. Never reverts.
    function totalQuoteOkbConverted() external view returns (uint256);

    /// @notice Minimum seconds between buybacks, and between conversions of the same quote.
    /// @dev Anyone can call. Never reverts.
    function buybackCooldown() external view returns (uint32);

    /// @notice Window in seconds over which the buyback reserve is spent gradually.
    /// @dev Anyone can call. Never reverts.
    function buybackPacingWindow() external view returns (uint32);

    /// @notice Smallest OKB buyback clip, and the minimum reserve needed before a buyback can run.
    /// @dev Anyone can call. Never reverts.
    function minBuybackOkb() external view returns (uint256);

    /// @notice Largest OKB buyback clip.
    /// @dev Anyone can call. Never reverts.
    function maxBuybackOkb() external view returns (uint256);

    /// @notice OKB reward paid to the caller of a buyback or quote conversion, before the percentage cap.
    /// @dev Anyone can call. Never reverts.
    function buybackCallerReward() external view returns (uint256);

    /// @notice Cap on the caller reward as a share of the executed amount, in basis points.
    /// @dev Anyone can call. Never reverts.
    function buybackCallerRewardMaxBps() external view returns (uint16);

    /// @notice Main TWAP window in seconds used for buyback price checks.
    /// @dev Anyone can call. Never reverts.
    function buybackTwapWindow() external view returns (uint32);

    /// @notice Shortest TWAP history in seconds accepted for buyback price checks.
    /// @dev Anyone can call. Never reverts.
    function buybackMinTwapWindow() external view returns (uint32);

    /// @notice Largest allowed price deviation from the TWAP during a buyback, in basis points.
    /// @dev Anyone can call. Never reverts.
    function buybackMaxDeviationBps() external view returns (uint16);

    /// @notice Timestamp of the last buyback, or 0 if none has run.
    /// @dev Anyone can call. Never reverts.
    function lastBuybackTime() external view returns (uint64);

    /// @notice Start timestamp of the current buyback pacing epoch.
    /// @dev Anyone can call. Never reverts.
    function buybackEpochStart() external view returns (uint64);

    /// @notice OKB budget snapshotted at the start of the current pacing epoch.
    /// @dev Anyone can call. Never reverts.
    function buybackEpochBudget() external view returns (uint256);

    /// @notice Conversion route used to turn a quote token's buyback reserve into OKB.
    /// @dev Anyone can call. Never reverts.
    /// @param quote Quote token to look up.
    /// @return intermediate Intermediate token for a 2-hop route, or zero for a direct route to WOKB.
    /// @return poolFee Fee tier of the first pool. Zero means no route is configured.
    /// @return secondPoolFee Fee tier of the second pool, or zero for a direct route.
    /// @return maxDeviationBps Largest allowed price deviation from the TWAP on each hop.
    /// @return lastConvertTime Timestamp of the last conversion for this quote.
    /// @return minQuoteAmount Smallest quote reserve and clip for a conversion.
    /// @return maxQuoteAmount Largest quote clip per conversion.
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

    /// @notice Size of the next OKB buyback clip under the pacing rules, or 0 if the reserve is below `minBuybackOkb`.
    /// @dev Anyone can call. Never reverts.
    /// @return Next buyback clip in OKB.
    function nextBuybackAmount() external view returns (uint256);

    /// @notice Checks whether `pokeBuyback` could run now, based on the main token, cooldown, reserve, and price.
    /// @dev Anyone can call. Never reverts; returns `ready` false instead.
    /// @return ready True if a buyback could run now.
    /// @return clipAmount OKB clip that would be used.
    /// @return nextEligibleTime Earliest timestamp the cooldown allows, or 0 if the main token is not set.
    function canPokeBuyback() external view returns (bool ready, uint256 clipAmount, uint256 nextEligibleTime);

    /// @notice Sets the DirectLaunchFactory and LpLocker once and locks them.
    /// @dev Only the owner can call. Can be called only once.
    /// @param factory_ DirectLaunchFactory address.
    /// @param locker_ LpLocker address.
    /// @dev Reverts if the caller is not the owner, if wiring is already locked, or if either address is zero.
    function setWiring(address factory_, address locker_) external;

    /// @notice Sets the TaxRouter once and locks it.
    /// @dev Only the owner can call. Can be called only once.
    /// @param taxRouter_ TaxRouter address.
    /// @dev Reverts if the caller is not the owner, if the TaxRouter is already locked, or if `taxRouter_` is zero.
    function setTaxRouter(address taxRouter_) external;

    /// @notice Sets the main token that buybacks buy and burn, locks it, and tries to grow its pool's oracle.
    /// @dev Only the owner can call. Can be called only once.
    /// @param _mainToken Launch token quoted in WOKB.
    /// @dev Reverts if the caller is not the owner, if the main token is already locked, if wiring is incomplete,
    ///      if `_mainToken` is zero or not a launch token, or if it is not quoted in WOKB.
    function setAndLockMainToken(address _mainToken) external;

    /// @notice Asks the main token's WOKB pool to grow its price observation slots to `targetCardinality`.
    /// @dev Anyone can call.
    /// @param targetCardinality Requested number of observation slots.
    /// @dev Reverts if the main token is not locked, or if the main token's WOKB pool does not exist.
    function growMainPoolOracle(uint16 targetCardinality) external;

    /// @notice Sets the buyback cooldown, pacing window, and smallest and largest OKB buyback clip.
    /// @dev Only the owner can call.
    /// @param cooldown_ Seconds between buybacks, from 1 minute to 1 day.
    /// @param pacingWindow_ Pacing window in seconds, from 1 hour to 30 days, and at least 10 times the cooldown.
    /// @param minBuybackOkb_ Smallest clip, at least 0.001 OKB and not above `maxBuybackOkb_`.
    /// @param maxBuybackOkb_ Largest clip, at most 500 OKB.
    /// @dev Reverts if the caller is not the owner, and `InvalidParameter` if any value is outside these limits.
    function setBuybackSchedule(
        uint32 cooldown_,
        uint32 pacingWindow_,
        uint256 minBuybackOkb_,
        uint256 maxBuybackOkb_
    ) external;

    /// @notice Sets the OKB reward for callers of buybacks and quote conversions, and its cap as a share of the trade.
    /// @dev Only the owner can call.
    /// @param callerRewardOkb_ Caller reward in OKB, at most 0.01 OKB.
    /// @param callerRewardMaxBps_ Cap as a share of the executed amount, at most 200 bps (2%).
    /// @dev Reverts if the caller is not the owner, and `InvalidParameter` if either value is above its maximum.
    function setBuybackCallerReward(uint256 callerRewardOkb_, uint16 callerRewardMaxBps_) external;

    /// @notice Sets the TWAP windows and the largest allowed price deviation for buyback price checks.
    /// @dev Only the owner can call.
    /// @param twapWindow_ Main TWAP window in seconds, at most 2 hours.
    /// @param minTwapWindow_ Shortest accepted TWAP history in seconds, at least 5 minutes and not above `twapWindow_`.
    /// @param maxDeviationBps_ Largest allowed deviation, from 100 to 1,000 bps.
    /// @dev Reverts if the caller is not the owner, and `InvalidParameter` if any value is outside these limits.
    function setBuybackPriceGuard(uint32 twapWindow_, uint32 minTwapWindow_, uint16 maxDeviationBps_) external;

    /// @notice Configures a direct (quote to WOKB) or 2-hop (quote to intermediate to WOKB) conversion route.
    /// @dev Only the owner can call. Before routes are locked, routes can be set or cleared freely. After locking,
    ///      a configured route keeps its pools: `poolFee` of 0 pauses it, and matching pools update its bounds.
    ///      A new route for an unconfigured quote then needs `proposeQuoteConversionRoute` and a 48-hour delay.
    /// @param quote Quote token. Must not be zero or WOKB.
    /// @param poolFee Fee tier of the first pool, or 0 to clear (before locking) or pause (after locking).
    /// @param intermediate Intermediate token for a 2-hop route, or zero for a direct route.
    /// @param secondPoolFee Fee tier of the second pool, or 0 for a direct route.
    /// @param maxDeviationBps Largest allowed deviation per hop, from 25 to 1,000 bps.
    /// @param minQuoteAmount Smallest quote reserve and clip. Must be nonzero.
    /// @param maxQuoteAmount Largest quote clip. Must be at least `minQuoteAmount`.
    /// @dev Reverts if the caller is not the owner, `QuoteMismatch` if `quote` is zero or WOKB, `QuoteRouteLocked`
    ///      if routes are locked and the quote is unconfigured or the pools differ, `InvalidParameter` for bad
    ///      bounds, `NoRoute` if a required pool does not exist, and `InvalidIntermediate` for a bad intermediate.
    function setQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external;

    /// @notice Locks quote conversion routes, ending free route setup. Configured route pools become immutable.
    /// @dev Only the owner can call. Can be called only once.
    /// @dev Reverts if the caller is not the owner, and if routes are already locked.
    function lockQuoteConversionRoutes() external;

    /// @notice Pauses or resumes conversions for a configured quote route without changing its pools.
    /// @dev Only the owner can call.
    /// @param quote Quote token whose route is paused or resumed.
    /// @param paused True to pause, false to resume.
    /// @dev Reverts if the caller is not the owner, `QuoteMismatch` if `quote` is zero or WOKB, and
    ///      `QuoteRouteNotConfigured` if the quote has no route.
    function setQuoteRoutePaused(address quote, bool paused) external;

    /// @notice Proposes a new conversion route for an unconfigured quote after routes are locked. It can be
    ///         executed after 48 hours.
    /// @dev Only the owner can call.
    /// @param quote Quote token. Must not be zero or WOKB.
    /// @param poolFee Fee tier of the first pool. Must be nonzero.
    /// @param intermediate Intermediate token for a 2-hop route, or zero for a direct route.
    /// @param secondPoolFee Fee tier of the second pool, or 0 for a direct route.
    /// @param maxDeviationBps Largest allowed deviation per hop, from 25 to 1,000 bps.
    /// @param minQuoteAmount Smallest quote reserve and clip. Must be nonzero.
    /// @param maxQuoteAmount Largest quote clip. Must be at least `minQuoteAmount`.
    /// @dev Reverts if the caller is not the owner, `QuoteMismatch` if `quote` is zero or WOKB, `QuoteRouteLocked`
    ///      if the quote already has a route, `InvalidParameter` for bad inputs, `NoRoute` if a required pool does
    ///      not exist, and `InvalidIntermediate` for a bad intermediate.
    function proposeQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external;

    /// @notice Activates a proposed conversion route after its 48-hour delay has passed.
    /// @dev Only the owner can call.
    /// @param quote Quote token with a pending proposal.
    /// @dev Reverts if the caller is not the owner, `QuoteRouteLocked` if the quote already has a route,
    ///      `NoPendingQuoteRoute` if nothing is proposed, `QuoteRouteDelayNotElapsed` if 48 hours have not passed,
    ///      and if a required pool no longer exists.
    function executeQuoteConversionRoute(address quote) external;

    /// @notice Cancels a pending conversion route proposal.
    /// @dev Only the owner can call.
    /// @param quote Quote token with a pending proposal.
    /// @dev Reverts if the caller is not the owner, and `NoPendingQuoteRoute` if nothing is proposed.
    function cancelQuoteConversionRoute(address quote) external;

    /// @notice Pays the caller all native OKB creator fees credited to them.
    /// @dev Any fee recipient can call for their own balance.
    /// @dev Reverts with `NothingToClaim` if the caller has no creator fees, and `ClaimFailed` if the OKB transfer fails.
    function claimCreatorFees() external;

    /// @notice Pays the caller all creator fees credited to them in an ERC-20 quote token.
    /// @dev Any fee recipient can call for their own balance.
    /// @param quote Quote token to claim.
    /// @dev Reverts with `NothingToClaim` if the caller has no creator fees in `quote`. Also reverts if the transfer fails.
    function claimCreatorFeesQuote(address quote) external;

    /// @notice Sends all accrued native OKB treasury fees to the platform treasury.
    /// @dev Anyone can call. The funds always go to the treasury, never to the caller.
    /// @dev Reverts with `NothingToClaim` if there are no treasury fees, and `ClaimFailed` if the OKB transfer fails.
    function claimTreasuryFees() external;

    /// @notice Sends all accrued treasury fees in an ERC-20 quote token to the platform treasury.
    /// @dev Anyone can call. The funds always go to the treasury, never to the caller.
    /// @param quote Quote token to send.
    /// @dev Reverts with `NothingToClaim` if there are no treasury fees in `quote`. Also reverts if the transfer fails.
    function claimTreasuryFeesQuote(address quote) external;

    /// @notice Spends one paced clip of the OKB buyback reserve to buy the main token, sends it to the burn
    ///         address, and pays the caller a reward. The price is limited by the TWAP.
    /// @dev Anyone can call.
    /// @return okbSpent OKB spent on the buy.
    /// @return tokensBurned Main tokens bought and burned.
    /// @return callerReward OKB reward paid to the caller.
    /// @dev Reverts if the main token is not locked, if the cooldown has not passed, if the reserve is below
    ///      `minBuybackOkb`, if the pool or TWAP is unavailable, or if the executed fill is too small.
    function pokeBuyback() external returns (uint256 okbSpent, uint256 tokensBurned, uint256 callerReward);

    /// @notice Converts one paced clip of a quote token's buyback reserve into OKB along its configured route,
    ///         adds the OKB to the buyback reserve, and pays the caller a reward. Prices are limited by the TWAP.
    /// @dev Anyone can call.
    /// @param quote Quote token whose reserve is converted.
    /// @return quoteSpent Quote tokens converted.
    /// @return okbAdded OKB added to the buyback reserve.
    /// @return callerReward OKB reward paid to the caller.
    /// @dev Reverts if the main token is not locked, if `quote` is zero or WOKB, if no route is configured, if the
    ///      route or its intermediate route is paused, if the cooldown has not passed, if the reserve is below the
    ///      route minimum, or if the executed fill is too small.
    function convertQuoteToBuyback(address quote)
        external
        returns (uint256 quoteSpent, uint256 okbAdded, uint256 callerReward);

    /// @notice Splits a fee amount into the creator share (about 70%), treasury share (10%), and buyback share (20%).
    /// @dev Anyone can call. Never reverts.
    /// @param feeAmount Fee amount to split.
    /// @return creatorShare Amount for the fee recipient.
    /// @return treasuryShare Amount for the platform treasury.
    /// @return buybackShare Amount for the buyback reserve.
    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare);
}
