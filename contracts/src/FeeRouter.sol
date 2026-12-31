// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {ISwapRouter02, IUniswapV3Factory, IUniswapV3Pool, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";
import {LaunchMath} from "./libraries/LaunchMath.sol";

/// @title FeeRouter
/// @notice Splits collected launch fees 70% creator / 10% platform treasury / 20% buyback and burn.
contract FeeRouter is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Nominal creator share of launch fees, 7000 bps (70%). The creator also receives rounding dust.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant CREATOR_BPS = 7000;
    /// @notice Platform treasury share of launch fees, 1000 bps (10%).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant TREASURY_BPS = 1000;
    /// @notice Buyback and burn share of launch fees, 2000 bps (20%).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant BUYBACK_BPS = 2000;
    /// @notice Basis point denominator, 10000, representing 100%.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant BPS_DENOMINATOR = 10_000;
    /// @notice Uniswap V3 fee tier of the main token buyback pool, 10000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Denominator for Uniswap V3 pool fees, 1000000.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant POOL_FEE_DENOMINATOR = 1_000_000;
    /// @notice Address that receives tokens bought back, 0x000000000000000000000000000000000000dEaD.
    /// @dev Anyone can call. Never reverts.
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    // Hard bounds for owner-adjustable automatic buyback parameters.
    /// @notice Shortest configurable buyback cooldown, 1 minute.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MIN_COOLDOWN_BOUND = 1 minutes;
    /// @notice Longest configurable buyback cooldown, 1 day.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MAX_COOLDOWN_BOUND = 1 days;
    /// @notice Shortest configurable buyback pacing window, 1 hour.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MIN_PACING_WINDOW_BOUND = 1 hours;
    /// @notice Longest configurable buyback pacing window, 30 days.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MAX_PACING_WINDOW_BOUND = 30 days;
    /// @notice Lowest configurable minimum buyback amount, 0.001 OKB.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MIN_BUYBACK_OKB_FLOOR = 0.001 ether;
    /// @notice Highest configurable maximum buyback amount, 500 OKB.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_BUYBACK_OKB_CEILING = 500 ether;
    /// @notice Highest configurable caller reward, 0.01 OKB.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_CALLER_REWARD_OKB_BOUND = 0.01 ether;
    /// @notice Highest configurable caller reward share, 200 bps (2%).
    /// @dev Anyone can call. Never reverts.
    uint16 public constant MAX_CALLER_REWARD_BPS_BOUND = 200; // 2.00% max share of executed buy
    /// @notice Shortest configurable minimum TWAP window, 5 minutes.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MIN_TWAP_WINDOW_BOUND = 5 minutes;
    /// @notice Longest configurable target TWAP window, 2 hours.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MAX_TWAP_WINDOW_BOUND = 2 hours;
    /// @notice Short TWAP window used alongside the configured TWAP, 3 minutes.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant SHORT_TWAP_WINDOW = 3 minutes;
    /// @notice Lowest configurable price deviation for main token buybacks, 100 bps (1%).
    /// @dev Anyone can call. Never reverts.
    uint16 public constant MIN_DEVIATION_BPS_BOUND = 100; // 1.00% for mainToken 1%-fee pool
    /// @notice Lowest configurable price deviation for quote conversion routes, 25 bps (0.25%).
    /// @dev Anyone can call. Never reverts.
    uint16 public constant MIN_ROUTE_DEVIATION_BPS_BOUND = 25; // 0.25% floor for per-route quote pools
    /// @notice Highest configurable price deviation for buybacks and quote conversions, 1000 bps (10%).
    /// @dev Anyone can call. Never reverts.
    uint16 public constant MAX_DEVIATION_BPS_BOUND = 1000; // 10.00%
    /// @notice Default price observation capacity requested when configuring pools, 600 observations.
    /// @dev Anyone can call. Never reverts.
    uint16 public constant DEFAULT_ORACLE_CARDINALITY = 600; // 10m at 1s/block (~13M gas, wallet-friendly)
    /// @notice Suggested price observation capacity for fuller main pool history, 2000 observations.
    /// @dev Anyone can call. Never reverts.
    uint16 public constant TARGET_ORACLE_CARDINALITY = 2000; // 33.3m at 1s/block (full 30m TWAP coverage)
    /// @notice Delay between proposing and executing a quote conversion route, 48 hours.
    /// @dev Anyone can call. Never reverts.
    uint64 public constant QUOTE_ROUTE_DELAY = 48 hours;

    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    struct QuoteConversionRoute {
        address intermediate; // address(0) for direct quote/WOKB, or canonical stablecoin (USDC/USDG/USDT0) for 2-hop
        uint24 poolFee; // Hop 1 fee: quote -> WOKB (1-hop) or quote -> intermediate (2-hop)
        uint24 secondPoolFee; // Hop 2 fee: intermediate -> WOKB (0 for 1-hop)
        uint16 maxDeviationBps; // Per-route max TWAP deviation per hop (25..1000 bps)
        uint64 lastConvertTime;
        uint256 minQuoteAmount;
        uint256 maxQuoteAmount;
    }

    struct PendingQuoteConversionRoute {
        address intermediate;
        uint24 poolFee;
        uint24 secondPoolFee;
        uint16 maxDeviationBps;
        uint64 executeAfter;
        uint256 minQuoteAmount;
        uint256 maxQuoteAmount;
    }

    /// @notice Immutable recipient of all platform treasury fees.
    /// @dev Anyone can call. Never reverts.
    address public immutable platformTreasury;
    /// @notice Wrapped OKB contract used for buybacks and quote conversions.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;
    /// @notice SwapRouter02 contract used to execute buybacks and quote conversions.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;
    /// @notice Uniswap V3 factory used to look up trading pools.
    /// @dev Anyone can call. Never reverts.
    IUniswapV3Factory public immutable v3Factory;

    /// @notice Launch factory that identifies launch tokens and their fee recipients and quote assets.
    /// @dev Anyone can call. Never reverts.
    IDirectLaunchFactory public factory;
    /// @notice Liquidity locker authorized to submit fees.
    /// @dev Anyone can call. Never reverts.
    address public locker;
    /// @notice Tax router authorized to submit fees, or zero if not yet set.
    /// @dev Anyone can call. Never reverts.
    address public taxRouter;
    /// @notice Whether the launch factory and liquidity locker have been permanently set.
    /// @dev Anyone can call. Never reverts.
    bool public wiringLocked;
    /// @notice Whether the tax router has been permanently set.
    /// @dev Anyone can call. Never reverts.
    bool public taxRouterLocked;

    /// @notice Token bought and burned by automatic buybacks.
    /// @dev Anyone can call. Never reverts.
    address public mainToken;
    /// @notice Whether the main token has been permanently selected.
    /// @dev Anyone can call. Never reverts.
    bool public mainTokenLocked;

    // Owner-adjustable automatic buyback parameters (bounded by the constants above).
    /// @notice Minimum seconds between buybacks, and between conversions of the same quote token.
    /// @dev Anyone can call. Never reverts.
    uint32 public buybackCooldown = 15 minutes;
    /// @notice Length in seconds of the period over which buyback and conversion funds are paced.
    /// @dev Anyone can call. Never reverts.
    uint32 public buybackPacingWindow = 5 days;
    /// @notice Minimum pending OKB needed for a buyback and the lower bound on a buyback clip.
    /// @dev Anyone can call. Never reverts.
    uint256 public minBuybackOkb = 0.05 ether;
    /// @notice Maximum OKB allocated to a single buyback, including the caller reward.
    /// @dev Anyone can call. Never reverts.
    uint256 public maxBuybackOkb = 25 ether;
    /// @notice Maximum flat OKB reward paid to a buyback or conversion caller, also limited by
    ///         buybackCallerRewardMaxBps.
    /// @dev Anyone can call. Never reverts.
    uint256 public buybackCallerReward = 0.00005 ether;
    /// @notice Maximum caller reward as basis points of the executed amount.
    /// @dev Anyone can call. Never reverts.
    uint16 public buybackCallerRewardMaxBps = 50; // 0.50% cap of executed buy
    /// @notice Target long TWAP window in seconds.
    /// @dev Anyone can call. Never reverts.
    uint32 public buybackTwapWindow = 30 minutes;
    /// @notice Minimum seconds of pool price history required before a buyback or conversion.
    /// @dev Anyone can call. Never reverts.
    uint32 public buybackMinTwapWindow = 5 minutes;
    /// @notice Maximum allowed price deviation from TWAP for main token buybacks, in basis points.
    /// @dev Anyone can call. Never reverts.
    uint16 public buybackMaxDeviationBps = 300; // 3.00% from TWAP
    /// @notice Timestamp of the last successful buyback, or zero if none.
    /// @dev Anyone can call. Never reverts.
    uint64 public lastBuybackTime;

    // Linear 5-day epoch pacing state for pendingBuybackOKB.
    /// @notice Timestamp when the current buyback pacing epoch started.
    /// @dev Anyone can call. Never reverts.
    uint64 public buybackEpochStart;
    /// @notice OKB budget used to size buybacks in the current pacing epoch.
    /// @dev Anyone can call. Never reverts.
    uint256 public buybackEpochBudget;

    /// @notice Whether the pools of configured quote conversion routes are permanently locked.
    /// @dev Anyone can call. Never reverts.
    bool public quoteRoutesLocked;
    /// @notice Returns the conversion route and limits configured for a quote token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => QuoteConversionRoute) public quoteConversionRoutes;
    /// @notice Returns whether conversions are paused for a quote token's route.
    /// @dev Anyone can call. Never reverts.
    mapping(address => bool) public quoteRoutePaused;
    /// @notice Returns the pending conversion route proposal for a quote token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => PendingQuoteConversionRoute) public pendingQuoteRoutes;

    /// @notice Returns the unclaimed native OKB creator fees of a recipient.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public creatorFees;
    /// @notice Unclaimed native OKB fees owed to the platform treasury.
    /// @dev Anyone can call. Never reverts.
    uint256 public treasuryFees;
    /// @notice Returns the unclaimed ERC-20 creator fees of a recipient for a given quote token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;
    /// @notice Returns the unclaimed treasury fees in a given quote token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public treasuryFeesQuote;
    /// @notice Returns the buyback fees in a given quote token that have not been converted to OKB.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public pendingBuybackQuote;

    /// @notice Total native OKB fees received through routeFee().
    /// @dev Anyone can call. Never reverts.
    uint256 public totalFeesCollected;
    /// @notice Total native OKB fees credited to creators.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalCreatorFeesAccrued;
    /// @notice Total native OKB fees credited to the platform treasury.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalTreasuryFeesAccrued;
    /// @notice Native OKB available for future buybacks.
    /// @dev Anyone can call. Never reverts.
    uint256 public pendingBuybackOKB;
    /// @notice Total OKB spent swapping into the main token during buybacks.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalOkbSpentOnBuybacks;
    /// @notice Total main tokens sent to BURN_ADDRESS by buybacks.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalMainTokenBurned;
    /// @notice Total OKB rewards successfully paid to buyback and conversion callers.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalBuybackCallerRewardsPaid;
    /// @notice Total OKB obtained from quote conversions, before deducting caller rewards.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalQuoteOkbConverted;

    error ZeroAddress();
    error OnlyFeeSource();
    error WiringAlreadyLocked();
    error WiringIncomplete();
    error TaxRouterAlreadyLocked();
    error MainTokenAlreadyLocked();
    error MainTokenNotLocked();
    error InvalidMainToken();
    error UnknownToken();
    error RecipientMismatch();
    error NothingToClaim();
    error ClaimFailed();
    error InvalidAmount();
    error Slippage();
    error ZeroFee();
    error QuoteMismatch();
    error NoRoute();
    error OnlyWokb();
    error CooldownNotElapsed();
    error BelowBuybackThreshold();
    error PartialFillTooSmall();
    error TwapUnavailable();
    error PriceOutOfRange();
    error InvalidParameter();
    error QuoteRouteNotConfigured();
    error QuoteRouteLocked();
    error QuoteRoutesAlreadyLocked();
    error QuoteRoutePaused();
    error InvalidIntermediate();
    error NoPendingQuoteRoute();
    error QuoteRouteDelayNotElapsed();

    event WiringLocked(address indexed factory, address indexed locker);
    event TaxRouterLocked(address indexed taxRouter);
    event BuybackScheduleUpdated(
        uint32 cooldown, uint32 pacingWindow, uint256 minBuybackOkb, uint256 maxBuybackOkb
    );
    event BuybackCallerRewardUpdated(uint256 callerRewardOkb, uint16 callerRewardMaxBps);
    event BuybackPriceGuardUpdated(uint32 twapWindow, uint32 minTwapWindow, uint16 maxDeviationBps);
    event QuoteConversionRouteUpdated(
        address indexed quote,
        uint24 poolFee,
        address indexed intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    );
    event QuoteConversionRoutesLocked();
    event QuoteConversionRoutePaused(address indexed quote, bool paused);
    event QuoteConversionRouteProposed(
        address indexed quote,
        uint24 poolFee,
        address indexed intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount,
        uint64 executeAfter
    );
    event QuoteConversionRouteCancelled(address indexed quote);
    event FeeRouted(
        address indexed token,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event QuoteFeeRouted(
        address indexed token,
        address indexed quote,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event CreatorFeesClaimed(address indexed recipient, uint256 amount);
    event CreatorQuoteFeesClaimed(address indexed recipient, address indexed quote, uint256 amount);
    event TreasuryFeesClaimed(address indexed treasury, uint256 amount);
    event TreasuryQuoteFeesClaimed(address indexed treasury, address indexed quote, uint256 amount);
    event MainTokenLocked(address indexed token);
    event BuybackAccumulated(uint256 amount, uint256 pendingBuybackOKB);
    event BuybackAndBurn(uint256 okbSpent, uint256 tokensBurned);
    event AutoBuybackExecuted(
        address indexed caller,
        uint256 okbSpent,
        uint256 tokensBurned,
        uint256 callerReward,
        uint256 remainingPendingOkb
    );
    event QuoteConvertedToBuyback(
        address indexed quote, address indexed caller, uint256 quoteSpent, uint256 okbAdded, uint256 callerReward
    );

    /// @notice Deploys the fee router and permanently sets the treasury, wrapped OKB, swap router and V3 factory.
    /// @dev Only the deployer can execute this, once during deployment. Sets owner_ as the owner.
    /// @dev Reverts with OwnableInvalidOwner if owner_ is zero, or ZeroAddress if any other argument is zero.
    constructor(address owner_, address platformTreasury_, address wokb_, address swapRouter_, address v3Factory_)
        Ownable(owner_)
    {
        if (platformTreasury_ == address(0) || wokb_ == address(0) || swapRouter_ == address(0) || v3Factory_ == address(0))
        {
            revert ZeroAddress();
        }
        platformTreasury = platformTreasury_;
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        v3Factory = IUniswapV3Factory(v3Factory_);
    }

    /// @notice Sets the launch factory and liquidity locker once and permanently locks both addresses.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, WiringAlreadyLocked if already set, or
    ///      ZeroAddress if either address is zero.
    function setWiring(address factory_, address locker_) external onlyOwner {
        if (wiringLocked) revert WiringAlreadyLocked();
        if (factory_ == address(0) || locker_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        locker = locker_;
        wiringLocked = true;
        emit WiringLocked(factory_, locker_);
    }

    /// @notice Sets the tax router once as an additional authorized fee source and permanently locks it.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, TaxRouterAlreadyLocked if already set, or
    ///      ZeroAddress if taxRouter_ is zero.
    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouterLocked) revert TaxRouterAlreadyLocked();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        taxRouterLocked = true;
        emit TaxRouterLocked(taxRouter_);
    }

    /// @notice Sets the buyback cooldown, pacing window and minimum and maximum OKB amount per buyback.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers. Reverts with InvalidParameter unless the
    ///      cooldown is 1 minute to 1 day, the pacing window is 1 hour to 30 days and at least 10 times the cooldown,
    ///      the minimum buyback is at least 0.001 OKB, the maximum is at most 500 OKB, and the minimum does not exceed
    ///      the maximum.
    function setBuybackSchedule(
        uint32 cooldown_,
        uint32 pacingWindow_,
        uint256 minBuybackOkb_,
        uint256 maxBuybackOkb_
    ) external onlyOwner {
        if (cooldown_ < MIN_COOLDOWN_BOUND || cooldown_ > MAX_COOLDOWN_BOUND) revert InvalidParameter();
        if (
            pacingWindow_ < MIN_PACING_WINDOW_BOUND || pacingWindow_ > MAX_PACING_WINDOW_BOUND
                || uint256(pacingWindow_) < uint256(cooldown_) * 10
        ) revert InvalidParameter();
        if (
            minBuybackOkb_ < MIN_BUYBACK_OKB_FLOOR || maxBuybackOkb_ > MAX_BUYBACK_OKB_CEILING
                || minBuybackOkb_ > maxBuybackOkb_
        ) revert InvalidParameter();

        buybackCooldown = cooldown_;
        buybackPacingWindow = pacingWindow_;
        minBuybackOkb = minBuybackOkb_;
        maxBuybackOkb = maxBuybackOkb_;
        emit BuybackScheduleUpdated(cooldown_, pacingWindow_, minBuybackOkb_, maxBuybackOkb_);
    }

    /// @notice Sets the caller reward for buybacks and quote conversions. The reward is the lesser of callerRewardOkb_
    ///         and callerRewardMaxBps_ of the executed amount. Setting either to zero disables the reward.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, or InvalidParameter if the reward exceeds 0.01
    ///      OKB or the percentage cap exceeds 200 bps (2%).
    function setBuybackCallerReward(uint256 callerRewardOkb_, uint16 callerRewardMaxBps_) external onlyOwner {
        if (callerRewardOkb_ > MAX_CALLER_REWARD_OKB_BOUND || callerRewardMaxBps_ > MAX_CALLER_REWARD_BPS_BOUND) {
            revert InvalidParameter();
        }
        buybackCallerReward = callerRewardOkb_;
        buybackCallerRewardMaxBps = callerRewardMaxBps_;
        emit BuybackCallerRewardUpdated(callerRewardOkb_, callerRewardMaxBps_);
    }

    /// @notice Sets the target TWAP window, the minimum price history required before trading, and the maximum price
    ///         deviation for main token buybacks.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers. Reverts with InvalidParameter unless the minimum
    ///      window is at least 5 minutes, the target window is at most 2 hours and no shorter than the minimum, and the
    ///      deviation is 100 to 1000 bps (1% to 10%).
    function setBuybackPriceGuard(uint32 twapWindow_, uint32 minTwapWindow_, uint16 maxDeviationBps_)
        external
        onlyOwner
    {
        if (
            minTwapWindow_ < MIN_TWAP_WINDOW_BOUND || twapWindow_ > MAX_TWAP_WINDOW_BOUND
                || minTwapWindow_ > twapWindow_
        ) revert InvalidParameter();
        if (maxDeviationBps_ < MIN_DEVIATION_BPS_BOUND || maxDeviationBps_ > MAX_DEVIATION_BPS_BOUND) {
            revert InvalidParameter();
        }
        buybackTwapWindow = twapWindow_;
        buybackMinTwapWindow = minTwapWindow_;
        buybackMaxDeviationBps = maxDeviationBps_;
        emit BuybackPriceGuardUpdated(twapWindow_, minTwapWindow_, maxDeviationBps_);
    }

    /// @notice Permanently locks the pools of configured quote conversion routes. After locking, new routes need a
    ///         proposal and a 48-hour delay.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, or QuoteRoutesAlreadyLocked if already locked.
    function lockQuoteConversionRoutes() external onlyOwner {
        if (quoteRoutesLocked) revert QuoteRoutesAlreadyLocked();
        quoteRoutesLocked = true;
        emit QuoteConversionRoutesLocked();
    }

    /// @notice Pauses or resumes an existing quote conversion route without changing its pools.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, QuoteMismatch if quote is zero or WOKB, or
    ///      QuoteRouteNotConfigured if the quote has no route.
    function setQuoteRoutePaused(address quote, bool paused) external onlyOwner {
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (quoteConversionRoutes[quote].poolFee == 0) revert QuoteRouteNotConfigured();
        quoteRoutePaused[quote] = paused;
        emit QuoteConversionRoutePaused(quote, paused);
    }

    /// @notice Configures or updates a one-hop (quote to WOKB) or two-hop (quote to intermediate to WOKB) conversion
    ///         route and enables it. Before route locking, poolFee == 0 clears the route. After locking, poolFee == 0
    ///         pauses an existing route while keeping its pools, and updating it requires the same pools. New routes
    ///         after locking require proposeQuoteConversionRoute().
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers or QuoteMismatch if quote is zero or WOKB.
    /// @dev After locking, reverts with QuoteRouteLocked if the quote has no existing route or the new nonzero route
    ///      changes its pools.
    /// @dev When setting or updating bounds, reverts with InvalidParameter if minQuoteAmount is zero, maxQuoteAmount is
    ///      below minQuoteAmount, or maxDeviationBps is outside 25 to 1000 bps.
    /// @dev Before locking, a new route also reverts with InvalidParameter for inconsistent hop settings,
    ///      InvalidIntermediate if a two-hop intermediate lacks a direct WOKB route with the same secondPoolFee, or
    ///      NoRoute if a required V3 pool does not exist. The V3 factory lookup can also revert. Oracle expansion is
    ///      best effort and its failure does not revert.
    function setQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external onlyOwner {
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        QuoteConversionRoute storage route = quoteConversionRoutes[quote];

        if (quoteRoutesLocked) {
            if (route.poolFee == 0) revert QuoteRouteLocked();
            if (poolFee == 0) {
                quoteRoutePaused[quote] = true;
                emit QuoteConversionRoutePaused(quote, true);
                return;
            }
            if (
                poolFee != route.poolFee || intermediate != route.intermediate
                    || secondPoolFee != route.secondPoolFee
            ) {
                revert QuoteRouteLocked();
            }
            _validateRouteBounds(maxDeviationBps, minQuoteAmount, maxQuoteAmount);
            route.maxDeviationBps = maxDeviationBps;
            route.minQuoteAmount = minQuoteAmount;
            route.maxQuoteAmount = maxQuoteAmount;
            if (quoteRoutePaused[quote]) {
                quoteRoutePaused[quote] = false;
                emit QuoteConversionRoutePaused(quote, false);
            }
            emit QuoteConversionRouteUpdated(
                quote, poolFee, intermediate, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount
            );
            return;
        }

        if (poolFee == 0) {
            route.poolFee = 0;
            route.intermediate = address(0);
            route.secondPoolFee = 0;
            route.maxDeviationBps = 0;
            route.minQuoteAmount = 0;
            route.maxQuoteAmount = 0;
            quoteRoutePaused[quote] = false;
            emit QuoteConversionRouteUpdated(quote, 0, address(0), 0, 0, 0, 0);
            return;
        }

        _validateRouteBounds(maxDeviationBps, minQuoteAmount, maxQuoteAmount);
        _validateAndGrowRoutePools(quote, poolFee, intermediate, secondPoolFee, true);

        route.poolFee = poolFee;
        route.intermediate = intermediate;
        route.secondPoolFee = secondPoolFee;
        route.maxDeviationBps = maxDeviationBps;
        route.minQuoteAmount = minQuoteAmount;
        route.maxQuoteAmount = maxQuoteAmount;
        quoteRoutePaused[quote] = false;
        emit QuoteConversionRouteUpdated(
            quote, poolFee, intermediate, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount
        );
    }

    /// @notice Proposes a conversion route for a quote that has none. Replaces any existing proposal for that quote and
    ///         starts a new 48-hour delay. Does not expand pool oracles until execution.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, QuoteMismatch if quote is zero or WOKB,
    ///      QuoteRouteLocked if the quote already has a route, or NoRoute if a required V3 pool does not exist.
    /// @dev Reverts with InvalidParameter if poolFee is zero, minQuoteAmount is zero, maxQuoteAmount is below
    ///      minQuoteAmount, maxDeviationBps is outside 25 to 1000 bps, or hop settings are inconsistent. Reverts with
    ///      InvalidIntermediate if a two-hop intermediate lacks a direct WOKB route with the same secondPoolFee. The V3
    ///      factory lookup can also revert.
    function proposeQuoteConversionRoute(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        uint16 maxDeviationBps,
        uint256 minQuoteAmount,
        uint256 maxQuoteAmount
    ) external onlyOwner {
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (quoteConversionRoutes[quote].poolFee != 0) revert QuoteRouteLocked();
        if (poolFee == 0) revert InvalidParameter();

        _validateRouteBounds(maxDeviationBps, minQuoteAmount, maxQuoteAmount);
        _validateAndGrowRoutePools(quote, poolFee, intermediate, secondPoolFee, false);

        uint64 executeAfter = uint64(block.timestamp) + QUOTE_ROUTE_DELAY;
        pendingQuoteRoutes[quote] = PendingQuoteConversionRoute({
            intermediate: intermediate,
            poolFee: poolFee,
            secondPoolFee: secondPoolFee,
            maxDeviationBps: maxDeviationBps,
            executeAfter: executeAfter,
            minQuoteAmount: minQuoteAmount,
            maxQuoteAmount: maxQuoteAmount
        });
        emit QuoteConversionRouteProposed(
            quote, poolFee, intermediate, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount, executeAfter
        );
    }

    /// @notice Activates a proposed quote conversion route after its 48-hour delay, clears the proposal and tries to
    ///         expand the pools' price oracles.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, QuoteRouteLocked if the quote already has a
    ///      route, NoPendingQuoteRoute if there is no proposal, or QuoteRouteDelayNotElapsed if the delay has not
    ///      passed.
    /// @dev Revalidates the route and reverts with NoRoute if a pool is missing, or InvalidParameter or
    ///      InvalidIntermediate if the route is no longer valid. The V3 factory lookup can also revert. Oracle
    ///      expansion is best effort.
    function executeQuoteConversionRoute(address quote) external onlyOwner {
        if (quoteConversionRoutes[quote].poolFee != 0) revert QuoteRouteLocked();
        PendingQuoteConversionRoute memory p = pendingQuoteRoutes[quote];
        if (p.executeAfter == 0) revert NoPendingQuoteRoute();
        if (block.timestamp < p.executeAfter) revert QuoteRouteDelayNotElapsed();

        delete pendingQuoteRoutes[quote];
        _validateAndGrowRoutePools(quote, p.poolFee, p.intermediate, p.secondPoolFee, true);

        QuoteConversionRoute storage route = quoteConversionRoutes[quote];
        route.poolFee = p.poolFee;
        route.intermediate = p.intermediate;
        route.secondPoolFee = p.secondPoolFee;
        route.maxDeviationBps = p.maxDeviationBps;
        route.minQuoteAmount = p.minQuoteAmount;
        route.maxQuoteAmount = p.maxQuoteAmount;
        quoteRoutePaused[quote] = false;
        emit QuoteConversionRouteUpdated(
            quote, p.poolFee, p.intermediate, p.secondPoolFee, p.maxDeviationBps, p.minQuoteAmount, p.maxQuoteAmount
        );
    }

    /// @notice Cancels the pending conversion route proposal for a quote.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, or NoPendingQuoteRoute if the quote has no
    ///      pending proposal.
    function cancelQuoteConversionRoute(address quote) external onlyOwner {
        if (pendingQuoteRoutes[quote].executeAfter == 0) revert NoPendingQuoteRoute();
        delete pendingQuoteRoutes[quote];
        emit QuoteConversionRouteCancelled(quote);
    }

    function _validateRouteBounds(uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount)
        internal
        pure
    {
        if (minQuoteAmount == 0 || maxQuoteAmount < minQuoteAmount) {
            revert InvalidParameter();
        }
        if (maxDeviationBps < MIN_ROUTE_DEVIATION_BPS_BOUND || maxDeviationBps > MAX_DEVIATION_BPS_BOUND) {
            revert InvalidParameter();
        }
    }

    function _validateAndGrowRoutePools(
        address quote,
        uint24 poolFee,
        address intermediate,
        uint24 secondPoolFee,
        bool growOracle
    ) internal {
        if (intermediate == address(0)) {
            if (secondPoolFee != 0) revert InvalidParameter();
            address pool = v3Factory.getPool(quote, wokb, poolFee);
            if (pool == address(0)) revert NoRoute();
            if (growOracle) _bestEffortGrowOracle(pool, DEFAULT_ORACLE_CARDINALITY);
        } else {
            if (intermediate == quote || intermediate == wokb || secondPoolFee == 0) revert InvalidParameter();
            QuoteConversionRoute storage interRoute = quoteConversionRoutes[intermediate];
            if (interRoute.poolFee == 0 || interRoute.intermediate != address(0) || secondPoolFee != interRoute.poolFee)
            {
                revert InvalidIntermediate();
            }
            address pool1 = v3Factory.getPool(quote, intermediate, poolFee);
            address pool2 = v3Factory.getPool(intermediate, wokb, secondPoolFee);
            if (pool1 == address(0) || pool2 == address(0)) revert NoRoute();
            if (growOracle) {
                _bestEffortGrowOracle(pool1, DEFAULT_ORACLE_CARDINALITY);
                _bestEffortGrowOracle(pool2, DEFAULT_ORACLE_CARDINALITY);
            }
        }
    }

    /// @notice Records the native OKB sent with this call as a launch fee: 10% for the treasury, 20% for buybacks and
    ///         the remainder for feeRecipient, including rounding dust.
    /// @dev Only the configured locker or tax router can call.
    /// @dev Reverts with OnlyFeeSource for other callers, ZeroFee if no OKB is sent, UnknownToken if wiring is not
    ///      locked or the token is not a launch token, or RecipientMismatch if feeRecipient is zero or differs from the
    ///      token's registered recipient. Factory lookups and accounting overflow can also revert.
    function routeFee(address token, address feeRecipient) external payable {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (msg.value == 0) revert ZeroFee();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();

        uint256 treasuryShare = (msg.value * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (msg.value * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = msg.value - treasuryShare - buybackShare;

        creatorFees[feeRecipient] += creatorShare;
        treasuryFees += treasuryShare;
        pendingBuybackOKB += buybackShare;
        totalFeesCollected += msg.value;
        totalCreatorFeesAccrued += creatorShare;
        totalTreasuryFeesAccrued += treasuryShare;

        emit FeeRouted(token, feeRecipient, msg.value, creatorShare, treasuryShare, buybackShare);
        if (buybackShare > 0) {
            emit BuybackAccumulated(buybackShare, pendingBuybackOKB);
        }
    }

    /// @notice Pulls amount of an ERC-20 quote token from the caller and records it as a launch fee: 10% for the
    ///         treasury, 20% for buybacks and the remainder for feeRecipient, including rounding dust.
    /// @dev Only the configured locker or tax router can call.
    /// @dev Reverts with OnlyFeeSource for other callers, ZeroFee if amount is zero, QuoteMismatch if quote is zero,
    ///      WOKB or not the token's quote asset, UnknownToken if wiring is not locked or the token is not a launch
    ///      token, or RecipientMismatch if feeRecipient is zero or differs from the token's registered recipient.
    /// @dev Also reverts if the caller lacks tokens or allowance, the token transfer fails, a factory lookup fails, or
    ///      accounting overflows.
    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (amount == 0) revert ZeroFee();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();
        if (factory.quoteOf(token) != quote) revert QuoteMismatch();

        IERC20(quote).safeTransferFrom(msg.sender, address(this), amount);

        uint256 treasuryShare = (amount * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (amount * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = amount - treasuryShare - buybackShare;

        creatorFeesQuote[feeRecipient][quote] += creatorShare;
        treasuryFeesQuote[quote] += treasuryShare;
        pendingBuybackQuote[quote] += buybackShare;

        emit QuoteFeeRouted(token, quote, feeRecipient, amount, creatorShare, treasuryShare, buybackShare);
    }

    /// @notice Pays the caller all of the native OKB creator fees credited to its address.
    /// @dev Anyone can call, but only to withdraw their own fees.
    /// @dev Reverts with NothingToClaim if the caller has no native creator fees, ClaimFailed if the OKB transfer
    ///      fails, or ReentrancyGuardReentrantCall on reentry.
    function claimCreatorFees() external nonReentrant {
        uint256 amount = creatorFees[msg.sender];
        if (amount == 0) revert NothingToClaim();
        creatorFees[msg.sender] = 0;
        emit CreatorFeesClaimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    /// @notice Pays the caller all of the creator fees credited to its address in the given quote token.
    /// @dev Anyone can call, but only to withdraw their own fees.
    /// @dev Reverts with NothingToClaim if the caller has no creator fees in that quote token, or if the token transfer
    ///      fails. Reverts with ReentrancyGuardReentrantCall on reentry.
    function claimCreatorFeesQuote(address quote) external nonReentrant {
        uint256 amount = creatorFeesQuote[msg.sender][quote];
        if (amount == 0) revert NothingToClaim();
        creatorFeesQuote[msg.sender][quote] = 0;
        emit CreatorQuoteFeesClaimed(msg.sender, quote, amount);
        IERC20(quote).safeTransfer(msg.sender, amount);
    }

    /// @notice Sends all accrued native OKB treasury fees to the immutable platformTreasury.
    /// @dev Anyone can call; the recipient cannot be changed.
    /// @dev Reverts with NothingToClaim if there are no treasury fees, ClaimFailed if the treasury rejects the OKB
    ///      transfer, or ReentrancyGuardReentrantCall on reentry.
    function claimTreasuryFees() external nonReentrant {
        uint256 amount = treasuryFees;
        if (amount == 0) revert NothingToClaim();
        treasuryFees = 0;
        emit TreasuryFeesClaimed(platformTreasury, amount);
        (bool ok,) = platformTreasury.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    /// @notice Sends all accrued treasury fees in the given quote token to the immutable platformTreasury.
    /// @dev Anyone can call; the recipient cannot be changed.
    /// @dev Reverts with NothingToClaim if there are no treasury fees in that quote token, or if the token transfer
    ///      fails. Reverts with ReentrancyGuardReentrantCall on reentry.
    function claimTreasuryFeesQuote(address quote) external nonReentrant {
        uint256 amount = treasuryFeesQuote[quote];
        if (amount == 0) revert NothingToClaim();
        treasuryFeesQuote[quote] = 0;
        emit TreasuryQuoteFeesClaimed(platformTreasury, quote, amount);
        IERC20(quote).safeTransfer(platformTreasury, amount);
    }

    /// @notice Selects the token bought and burned by buybacks and permanently locks that choice. Tries to expand its
    ///         WOKB pool's price oracle; failure to expand the oracle does not undo the lock.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, MainTokenAlreadyLocked if already chosen,
    ///      WiringIncomplete if the factory and locker are not set, ZeroAddress if _mainToken is zero, InvalidMainToken
    ///      if it is not a launch token, or QuoteMismatch if its quote asset is not WOKB. Factory lookups can also
    ///      revert.
    function setAndLockMainToken(address _mainToken) external onlyOwner {
        if (mainTokenLocked) revert MainTokenAlreadyLocked();
        if (!wiringLocked) revert WiringIncomplete();
        if (_mainToken == address(0)) revert ZeroAddress();
        if (!factory.isLaunchToken(_mainToken)) revert InvalidMainToken();
        if (factory.quoteOf(_mainToken) != wokb) revert QuoteMismatch();
        mainToken = _mainToken;
        mainTokenLocked = true;
        emit MainTokenLocked(_mainToken);

        // Expand oracle cardinality to DEFAULT_ORACLE_CARDINALITY (600 = 10m at 1s/block, wallet-friendly gas).
        // Keepers or post-lock setup can top up to TARGET_ORACLE_CARDINALITY (2000 = 33.3m) via growMainPoolOracle().
        if (address(v3Factory).code.length > 0) {
            try v3Factory.getPool(wokb, _mainToken, POOL_FEE) returns (address pool) {
                if (pool != address(0) && pool.code.length > 0) {
                    _bestEffortGrowOracle(pool, DEFAULT_ORACLE_CARDINALITY);
                }
            } catch {}
        }
    }

    /// @notice Asks the main token's WOKB pool to increase its price observation capacity to targetCardinality. Does
    ///         not reduce existing capacity.
    /// @dev Anyone can call.
    /// @dev Reverts with MainTokenNotLocked if no main token is chosen or NoRoute if the pool does not exist. Also
    ///      reverts if the V3 factory or pool call fails, including when gas is insufficient.
    function growMainPoolOracle(uint16 targetCardinality) external {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        address pool = v3Factory.getPool(wokb, mainToken, POOL_FEE);
        if (pool == address(0)) revert NoRoute();
        IUniswapV3Pool(pool).increaseObservationCardinalityNext(targetCardinality);
    }

    /// @notice Returns the next paced OKB buyback amount, including the caller reward, or zero if pending buyback OKB
    ///         is below minBuybackOkb. Does not check the cooldown or price.
    /// @dev Anyone can call.
    /// @dev Never reverts; the stored buyback schedule is validated when set.
    function nextBuybackAmount() public view returns (uint256) {
        uint256 pending = pendingBuybackOKB;
        if (pending < minBuybackOkb) return 0;

        uint256 budget = pending;
        if (
            buybackEpochStart != 0
                && block.timestamp < uint256(buybackEpochStart) + uint256(buybackPacingWindow)
                && buybackEpochBudget > budget
        ) {
            budget = buybackEpochBudget;
        }

        uint256 intervals = uint256(buybackPacingWindow) / uint256(buybackCooldown);
        if (intervals == 0) intervals = 1;
        uint256 clip = budget / intervals;
        if (clip < minBuybackOkb) clip = minBuybackOkb;
        if (clip > maxBuybackOkb) clip = maxBuybackOkb;
        if (clip > pending) clip = pending;
        return clip;
    }

    /// @notice Reports whether a buyback currently meets its timing, balance and price checks, with the next amount and
    ///         earliest eligible time. Returns (false, 0, 0) if no main token is locked. Unavailable pools or price
    ///         history return not ready. A successful swap is not guaranteed.
    /// @dev Anyone can call.
    /// @dev Reverts if the V3 factory pool lookup fails, or if the main pool's slot0() fails after its TWAP has been
    ///      read.
    function canPokeBuyback() external view returns (bool ready, uint256 clipAmount, uint256 nextEligibleTime) {
        if (!mainTokenLocked) return (false, 0, 0);
        if (lastBuybackTime != 0) {
            uint256 eligible = uint256(lastBuybackTime) + uint256(buybackCooldown);
            if (block.timestamp < eligible) {
                return (false, nextBuybackAmount(), eligible);
            }
        }
        clipAmount = nextBuybackAmount();
        if (clipAmount == 0) return (false, 0, block.timestamp);

        address pool = v3Factory.getPool(wokb, mainToken, POOL_FEE);
        if (pool == address(0)) return (false, clipAmount, block.timestamp);
        bool zeroForOne = wokb < mainToken;
        (uint160 anchorSqrtPriceX96, bool ok) = _readPoolAnchorSqrtPrice(pool, zeroForOne);
        if (!ok) return (false, clipAmount, block.timestamp);

        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(anchorSqrtPriceX96, zeroForOne, buybackMaxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        bool inRange = zeroForOne ? spotSqrtPriceX96 > sqrtPriceLimitX96 : spotSqrtPriceX96 < sqrtPriceLimitX96;
        return (inRange, clipAmount, block.timestamp);
    }

    /// @notice Buys the main token with a paced amount of pending buyback OKB, sends the purchased tokens to
    ///         BURN_ADDRESS and pays the caller a capped reward. Uses the more conservative of the configured TWAP and
    ///         the 3-minute TWAP. Unspent OKB and any unpaid reward return to pending buyback funds.
    /// @dev Anyone can call.
    /// @dev Reverts with MainTokenNotLocked, CooldownNotElapsed, BelowBuybackThreshold, NoRoute, TwapUnavailable or
    ///      PriceOutOfRange if the required token, timing, funds, pool, price history or price is missing or invalid.
    /// @dev Reverts with InvalidAmount if reserving the caller reward leaves nothing to swap, PartialFillTooSmall if
    ///      too little OKB is swapped, or Slippage if no tokens are received or output is below the TWAP minimum.
    /// @dev Also reverts if wrapping, approving, swapping, unwrapping or transferring tokens fails, and with
    ///      ReentrancyGuardReentrantCall on reentry. A failed caller reward payment does not revert.
    function pokeBuyback()
        external
        nonReentrant
        returns (uint256 okbSpent, uint256 tokensBurned, uint256 callerReward)
    {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (lastBuybackTime != 0 && block.timestamp < uint256(lastBuybackTime) + uint256(buybackCooldown)) {
            revert CooldownNotElapsed();
        }

        uint256 targetClip = nextBuybackAmount();
        if (targetClip == 0) revert BelowBuybackThreshold();

        address pool = v3Factory.getPool(wokb, mainToken, POOL_FEE);
        if (pool == address(0)) revert NoRoute();

        bool zeroForOne = wokb < mainToken;
        (uint160 anchorSqrtPriceX96, bool ok) = _readPoolAnchorSqrtPrice(pool, zeroForOne);
        if (!ok) revert TwapUnavailable();

        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(anchorSqrtPriceX96, zeroForOne, buybackMaxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (zeroForOne ? spotSqrtPriceX96 <= sqrtPriceLimitX96 : spotSqrtPriceX96 >= sqrtPriceLimitX96) {
            revert PriceOutOfRange();
        }

        // SwapRouter02 pays with OKB left in it before pulling WOKB, which would leave this contract's WOKB unspent and
        // fail the buyback. Take any such OKB into the buyback budget first. See receive().
        (bool swept,) = address(swapRouter).call(abi.encodeWithSignature("refundETH()"));
        swept;

        // Snapshot or top up linear epoch budget before deducting targetClip.
        uint256 pendingBefore = pendingBuybackOKB;
        if (
            buybackEpochStart == 0
                || block.timestamp >= uint256(buybackEpochStart) + uint256(buybackPacingWindow)
        ) {
            buybackEpochStart = uint64(block.timestamp);
            buybackEpochBudget = pendingBefore;
        } else if (pendingBefore > buybackEpochBudget) {
            buybackEpochBudget = pendingBefore;
        }

        uint256 maxReward = _computeCallerReward(targetClip);
        uint256 swapAmount = targetClip - maxReward;
        if (swapAmount == 0) revert InvalidAmount();

        pendingBuybackOKB = pendingBefore - targetClip;

        IWOKB(wokb).deposit{value: swapAmount}();
        uint256 wokbBefore = IERC20(wokb).balanceOf(address(this));
        uint256 mainBefore = IERC20(mainToken).balanceOf(address(this));
        IERC20(wokb).forceApprove(address(swapRouter), swapAmount);

        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: wokb,
                tokenOut: mainToken,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: swapAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: sqrtPriceLimitX96
            })
        );
        IERC20(wokb).forceApprove(address(swapRouter), 0);

        okbSpent = wokbBefore - IERC20(wokb).balanceOf(address(this));
        tokensBurned = IERC20(mainToken).balanceOf(address(this)) - mainBefore;

        uint256 minFill = minBuybackOkb / 4;
        if (minFill > swapAmount) minFill = swapAmount;
        if (okbSpent < minFill) revert PartialFillTooSmall();
        if (tokensBurned == 0) revert Slippage();

        uint256 minOut = _minOutFromTwap(okbSpent, anchorSqrtPriceX96, zeroForOne, POOL_FEE, buybackMaxDeviationBps);
        if (tokensBurned < minOut) revert Slippage();

        uint256 unspentSwap = swapAmount - okbSpent;
        if (unspentSwap > 0) {
            IWOKB(wokb).withdraw(unspentSwap);
            pendingBuybackOKB += unspentSwap;
        }

        IERC20(mainToken).safeTransfer(BURN_ADDRESS, tokensBurned);

        lastBuybackTime = uint64(block.timestamp);
        totalOkbSpentOnBuybacks += okbSpent;
        totalMainTokenBurned += tokensBurned;

        callerReward = _computeCallerReward(okbSpent);
        if (callerReward > maxReward) callerReward = maxReward;
        if (maxReward > callerReward) {
            pendingBuybackOKB += (maxReward - callerReward);
        }

        if (callerReward > 0) {
            (bool paid,) = msg.sender.call{value: callerReward}("");
            if (paid) {
                totalBuybackCallerRewardsPaid += callerReward;
            } else {
                pendingBuybackOKB += callerReward;
                callerReward = 0;
            }
        }

        emit BuybackAndBurn(okbSpent, tokensBurned);
        emit AutoBuybackExecuted(msg.sender, okbSpent, tokensBurned, callerReward, pendingBuybackOKB);
    }

    /// @notice Converts a paced amount of pending quote-token buyback fees into OKB through the configured one-hop or
    ///         two-hop route, pays the caller a capped reward and adds the rest to pending buyback OKB.
    /// @dev Anyone can call.
    /// @dev Reverts with MainTokenNotLocked, QuoteMismatch for zero or WOKB, QuoteRouteNotConfigured, QuoteRoutePaused
    ///      if the route or its intermediate is paused, CooldownNotElapsed, or BelowBuybackThreshold if pending fees
    ///      are below the route minimum.
    /// @dev Each hop reverts with NoRoute, TwapUnavailable, PriceOutOfRange or Slippage if its pool or price history is
    ///      missing, or its price or output is outside allowed limits.
    /// @dev Reverts with PartialFillTooSmall if the first hop sells too little or the second hop does not sell all
    ///      intermediate tokens received. Also reverts if a pool, approval, swap or unwrap call fails, and with
    ///      ReentrancyGuardReentrantCall on reentry. A failed caller reward payment does not revert.
    function convertQuoteToBuyback(address quote)
        external
        nonReentrant
        returns (uint256 quoteSpent, uint256 okbAdded, uint256 callerReward)
    {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();

        QuoteConversionRoute storage route = quoteConversionRoutes[quote];
        uint24 poolFee = route.poolFee;
        if (poolFee == 0) revert QuoteRouteNotConfigured();
        if (quoteRoutePaused[quote]) revert QuoteRoutePaused();
        if (route.intermediate != address(0) && quoteRoutePaused[route.intermediate]) revert QuoteRoutePaused();
        if (
            route.lastConvertTime != 0
                && block.timestamp < uint256(route.lastConvertTime) + uint256(buybackCooldown)
        ) {
            revert CooldownNotElapsed();
        }

        uint256 pending = pendingBuybackQuote[quote];
        if (pending < route.minQuoteAmount) revert BelowBuybackThreshold();

        uint256 intervals = uint256(buybackPacingWindow) / uint256(buybackCooldown);
        if (intervals == 0) intervals = 1;
        uint256 targetQuote = pending / intervals;
        if (targetQuote < route.minQuoteAmount) targetQuote = route.minQuoteAmount;
        if (route.maxQuoteAmount > 0 && targetQuote > route.maxQuoteAmount) targetQuote = route.maxQuoteAmount;
        if (targetQuote > pending) targetQuote = pending;

        address intermediate = route.intermediate;
        uint16 devBps1 = route.maxDeviationBps;
        address hop1OutToken = intermediate == address(0) ? wokb : intermediate;

        uint256 hop1Out;
        (quoteSpent, hop1Out) = _executeGuardedHop(quote, hop1OutToken, poolFee, targetQuote, devBps1);

        uint256 minQuoteFill = route.minQuoteAmount / 4;
        if (minQuoteFill == 0) minQuoteFill = 1;
        if (minQuoteFill > targetQuote) minQuoteFill = targetQuote;
        if (quoteSpent < minQuoteFill) revert PartialFillTooSmall();

        uint256 wokbReceived;
        if (intermediate == address(0)) {
            wokbReceived = hop1Out;
        } else {
            uint16 devBps2 = devBps1;
            QuoteConversionRoute storage interRoute = quoteConversionRoutes[intermediate];
            if (
                interRoute.poolFee != 0 && interRoute.intermediate == address(0)
                    && interRoute.maxDeviationBps > 0 && interRoute.maxDeviationBps < devBps2
            ) {
                devBps2 = interRoute.maxDeviationBps;
            }
            uint256 interSpent;
            (interSpent, wokbReceived) = _executeGuardedHop(intermediate, wokb, route.secondPoolFee, hop1Out, devBps2);
            if (interSpent < hop1Out) revert PartialFillTooSmall();
        }

        pendingBuybackQuote[quote] = pending - quoteSpent;
        route.lastConvertTime = uint64(block.timestamp);

        IWOKB(wokb).withdraw(wokbReceived);
        totalQuoteOkbConverted += wokbReceived;

        callerReward = _computeCallerReward(wokbReceived);
        if (callerReward > 0) {
            (bool paid,) = msg.sender.call{value: callerReward}("");
            if (paid) {
                totalBuybackCallerRewardsPaid += callerReward;
            } else {
                callerReward = 0;
            }
        }

        okbAdded = wokbReceived - callerReward;
        pendingBuybackOKB += okbAdded;

        emit QuoteConvertedToBuyback(quote, msg.sender, quoteSpent, okbAdded, callerReward);
        if (okbAdded > 0) {
            emit BuybackAccumulated(okbAdded, pendingBuybackOKB);
        }
    }

    /// @notice Calculates the 70/10/20 split of feeAmount without moving funds. Treasury and buyback shares round down;
    ///         the creator receives the remainder.
    /// @dev Anyone can call.
    /// @dev Reverts on arithmetic overflow if feeAmount multiplied by 1000 or 2000 exceeds uint256.
    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)
    {
        treasuryShare = (feeAmount * TREASURY_BPS) / BPS_DENOMINATOR;
        buybackShare = (feeAmount * BUYBACK_BPS) / BPS_DENOMINATOR;
        creatorShare = feeAmount - treasuryShare - buybackShare;
    }

    function _executeGuardedHop(
        address tokenIn,
        address tokenOut,
        uint24 poolFee,
        uint256 amountIn,
        uint16 maxDeviationBps
    ) internal returns (uint256 spent, uint256 received) {
        address pool = v3Factory.getPool(tokenIn, tokenOut, poolFee);
        if (pool == address(0)) revert NoRoute();

        bool zeroForOne = tokenIn < tokenOut;
        (uint160 anchorSqrtPriceX96, bool ok) = _readPoolAnchorSqrtPrice(pool, zeroForOne);
        if (!ok) revert TwapUnavailable();

        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(anchorSqrtPriceX96, zeroForOne, maxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (zeroForOne ? spotSqrtPriceX96 <= sqrtPriceLimitX96 : spotSqrtPriceX96 >= sqrtPriceLimitX96) {
            revert PriceOutOfRange();
        }

        uint256 inBefore = IERC20(tokenIn).balanceOf(address(this));
        uint256 outBefore = IERC20(tokenOut).balanceOf(address(this));
        IERC20(tokenIn).forceApprove(address(swapRouter), amountIn);

        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: poolFee,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: sqrtPriceLimitX96
            })
        );
        IERC20(tokenIn).forceApprove(address(swapRouter), 0);

        spent = inBefore - IERC20(tokenIn).balanceOf(address(this));
        received = IERC20(tokenOut).balanceOf(address(this)) - outBefore;
        if (spent == 0 || received == 0) revert Slippage();

        uint256 minOut = _minOutFromTwap(spent, anchorSqrtPriceX96, zeroForOne, poolFee, maxDeviationBps);
        if (received < minOut) revert Slippage();
    }

    function _bestEffortGrowOracle(address pool, uint16 target) internal {
        if (pool.code.length == 0) return;
        try IUniswapV3Pool(pool).slot0() returns (uint160, int24, uint16, uint16, uint16 cardNext, uint8, bool) {
            if (cardNext >= target) return;
        } catch {
            return;
        }
        try IUniswapV3Pool(pool).increaseObservationCardinalityNext(target) {} catch {}
    }

    function _computeCallerReward(uint256 okbAmount) internal view returns (uint256) {
        uint256 flat = buybackCallerReward;
        if (flat == 0 || buybackCallerRewardMaxBps == 0) return 0;
        uint256 pctCap = (okbAmount * uint256(buybackCallerRewardMaxBps)) / BPS_DENOMINATOR;
        return flat < pctCap ? flat : pctCap;
    }

    /// @notice Reads both the long TWAP (up to buybackTwapWindow) and the short TWAP (SHORT_TWAP_WINDOW)
    ///         in a single observe() call, returning the more conservative (buyer-favorable) anchor
    ///         so post-dump stale 30-min TWAPs cannot be sandwiched across a wide gap.
    function _readPoolAnchorSqrtPrice(address pool, bool zeroForOne)
        internal
        view
        returns (uint160 anchorSqrtPriceX96, bool ok)
    {
        uint16 obsIndex;
        uint16 obsCardinality;
        try IUniswapV3Pool(pool).slot0() returns (uint160, int24, uint16 idx, uint16 card, uint16, uint8, bool) {
            obsIndex = idx;
            obsCardinality = card;
        } catch {
            return (0, false);
        }
        if (obsCardinality == 0) return (0, false);

        uint16 oldestIndex = (obsIndex + 1) % obsCardinality;
        uint32 oldestTs;
        bool initialized;
        try IUniswapV3Pool(pool).observations(oldestIndex) returns (uint32 ts, int56, uint160, bool initd) {
            oldestTs = ts;
            initialized = initd;
        } catch {
            return (0, false);
        }
        if (!initialized) {
            try IUniswapV3Pool(pool).observations(0) returns (uint32 ts0, int56, uint160, bool initd0) {
                oldestTs = ts0;
                initialized = initd0;
            } catch {
                return (0, false);
            }
            if (!initialized) return (0, false);
        }

        uint32 availableAge;
        unchecked {
            availableAge = uint32(block.timestamp) - oldestTs;
        }
        if (availableAge < buybackMinTwapWindow) return (0, false);

        uint32 longWindow = availableAge < buybackTwapWindow ? availableAge : buybackTwapWindow;
        uint32[] memory secondsAgos = new uint32[](5);
        secondsAgos[0] = longWindow;
        secondsAgos[1] = SHORT_TWAP_WINDOW;
        secondsAgos[2] = 10;
        secondsAgos[3] = 1;

        try IUniswapV3Pool(pool).observe(secondsAgos) returns (
            int56[] memory tickCumulatives,
            uint160[] memory
        ) {
            if (tickCumulatives.length < 5) return (0, false);
            // Use the cheapest output price among the long average and three slices of the last 3 minutes, so lifting a
            // price that just fell, even across a block boundary, cannot make this contract overpay.
            // For zeroForOne (selling token0 for token1), higher sqrtPriceX96 = more token1 per token0 = cheaper output.
            // For !zeroForOne (selling token1 for token0), lower sqrtPriceX96 = more token0 per token1 = cheaper output.
            anchorSqrtPriceX96 = _sqrtFromCumulative(tickCumulatives[4] - tickCumulatives[0], longWindow);
            for (uint256 i = 1; i < 4; ++i) {
                uint160 slice = _sqrtFromCumulative(
                    tickCumulatives[i + 1] - tickCumulatives[i], secondsAgos[i] - secondsAgos[i + 1]
                );
                if (zeroForOne ? slice > anchorSqrtPriceX96 : slice < anchorSqrtPriceX96) anchorSqrtPriceX96 = slice;
            }
            return (anchorSqrtPriceX96, true);
        } catch {
            return (0, false);
        }
    }

    function _sqrtFromCumulative(int56 tickDelta, uint32 window) internal pure returns (uint160) {
        int56 w = int56(uint56(window));
        int24 twapTick = int24(tickDelta / w);
        if (tickDelta < 0 && (tickDelta % w != 0)) {
            twapTick--;
        }
        return LaunchMath.getSqrtRatioAtTick(twapTick);
    }

    function _computeSqrtPriceLimit(uint160 twapSqrtPriceX96, bool zeroForOne, uint16 maxDeviationBps)
        internal
        pure
        returns (uint160)
    {
        uint256 sqrtFactor = Math.sqrt(Math.mulDiv(BPS_DENOMINATOR - uint256(maxDeviationBps), 1e18, BPS_DENOMINATOR))
            + 1;
        if (sqrtFactor > 1e9) sqrtFactor = 1e9;

        uint256 limit;
        if (zeroForOne) {
            limit = Math.mulDiv(uint256(twapSqrtPriceX96), sqrtFactor, 1e9, Math.Rounding.Ceil);
            if (limit <= MIN_SQRT_RATIO) limit = uint256(MIN_SQRT_RATIO) + 1;
            if (limit >= MAX_SQRT_RATIO) limit = uint256(MAX_SQRT_RATIO) - 1;
        } else {
            limit = Math.mulDiv(uint256(twapSqrtPriceX96), 1e9, sqrtFactor, Math.Rounding.Floor);
            if (limit >= MAX_SQRT_RATIO) limit = uint256(MAX_SQRT_RATIO) - 1;
            if (limit <= MIN_SQRT_RATIO) limit = uint256(MIN_SQRT_RATIO) + 1;
        }
        return uint160(limit);
    }

    function _minOutFromTwap(
        uint256 amountIn,
        uint160 twapSqrtPriceX96,
        bool zeroForOne,
        uint24 poolFee,
        uint16 maxDeviationBps
    ) internal pure returns (uint256) {
        uint256 amountInAfterFee = Math.mulDiv(amountIn, POOL_FEE_DENOMINATOR - uint256(poolFee), POOL_FEE_DENOMINATOR);
        uint256 expectedOut = _quoteFromSqrtPrice(amountInAfterFee, twapSqrtPriceX96, zeroForOne);
        return Math.mulDiv(expectedOut, BPS_DENOMINATOR - uint256(maxDeviationBps), BPS_DENOMINATOR);
    }

    function _quoteFromSqrtPrice(uint256 amountIn, uint160 sqrtPriceX96, bool zeroForOne)
        internal
        pure
        returns (uint256)
    {
        uint256 sp = uint256(sqrtPriceX96);
        if (sp == 0) return 0;
        if (zeroForOne) {
            if (sp <= type(uint128).max) {
                return Math.mulDiv(amountIn, sp * sp, 1 << 192);
            }
            uint256 ratioX128 = Math.mulDiv(sp, sp, 1 << 64);
            return Math.mulDiv(amountIn, ratioX128, 1 << 128);
        } else {
            if (sp <= type(uint128).max) {
                return Math.mulDiv(amountIn, 1 << 192, sp * sp);
            }
            uint256 ratioX128 = Math.mulDiv(sp, sp, 1 << 64);
            if (ratioX128 == 0) return 0;
            return Math.mulDiv(amountIn, 1 << 128, ratioX128);
        }
    }

    /// @notice Accepts native OKB sent by WOKB, as when unwrapping WOKB during buybacks and quote conversions, and OKB
    ///         swept from SwapRouter02, which is added to the buyback budget.
    /// @dev Only the WOKB contract and SwapRouter02 can call.
    /// @dev Reverts with OnlyWokb for any other sender.
    receive() external payable {
        if (msg.sender == address(swapRouter)) pendingBuybackOKB += msg.value;
        else if (msg.sender != wokb) revert OnlyWokb();
    }
}
