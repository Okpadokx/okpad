// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {ISwapRouter02, IUniswapV3Factory, IUniswapV3Pool, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";
import {LaunchMath} from "./libraries/LaunchMath.sol";

/// @title FeeRouter
/// @notice Splits collected launch fees 70% creator / 10% platform treasury / 20% buyback and burn.
contract FeeRouter is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant CREATOR_BPS = 7000;
    uint256 public constant TREASURY_BPS = 1000;
    uint256 public constant BUYBACK_BPS = 2000;
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint24 public constant POOL_FEE = 10_000;
    uint256 public constant POOL_FEE_DENOMINATOR = 1_000_000;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    // Hard bounds for owner-adjustable automatic buyback parameters.
    uint32 public constant MIN_COOLDOWN_BOUND = 1 minutes;
    uint32 public constant MAX_COOLDOWN_BOUND = 1 days;
    uint32 public constant MIN_PACING_WINDOW_BOUND = 1 hours;
    uint32 public constant MAX_PACING_WINDOW_BOUND = 30 days;
    uint256 public constant MIN_BUYBACK_OKB_FLOOR = 0.001 ether;
    uint256 public constant MAX_BUYBACK_OKB_CEILING = 500 ether;
    uint256 public constant MAX_CALLER_REWARD_OKB_BOUND = 0.01 ether;
    uint16 public constant MAX_CALLER_REWARD_BPS_BOUND = 200; // 2.00% max share of executed buy
    uint32 public constant MIN_TWAP_WINDOW_BOUND = 5 minutes;
    uint32 public constant MAX_TWAP_WINDOW_BOUND = 2 hours;
    uint16 public constant MIN_DEVIATION_BPS_BOUND = 100; // 1.00%
    uint16 public constant MAX_DEVIATION_BPS_BOUND = 1000; // 10.00%
    uint16 public constant DEFAULT_ORACLE_CARDINALITY = 180;

    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    struct QuoteConversionRoute {
        uint24 poolFee;
        uint256 minQuoteAmount;
        uint256 maxQuoteAmount;
        uint64 lastConvertTime;
    }

    address public immutable platformTreasury;
    address public immutable wokb;
    ISwapRouter02 public immutable swapRouter;
    IUniswapV3Factory public immutable v3Factory;

    IDirectLaunchFactory public factory;
    address public locker;
    address public taxRouter;
    bool public wiringLocked;
    bool public taxRouterLocked;

    address public buybackExecutor;
    address public mainToken;
    bool public mainTokenLocked;

    // Owner-adjustable automatic buyback parameters (bounded by the constants above).
    uint32 public buybackCooldown = 15 minutes;
    uint32 public buybackPacingWindow = 5 days;
    uint256 public minBuybackOkb = 0.05 ether;
    uint256 public maxBuybackOkb = 25 ether;
    uint256 public buybackCallerReward = 0.0005 ether;
    uint16 public buybackCallerRewardMaxBps = 100; // 1.00% cap of executed buy
    uint32 public buybackTwapWindow = 30 minutes;
    uint32 public buybackMinTwapWindow = 5 minutes;
    uint16 public buybackMaxDeviationBps = 300; // 3.00% from TWAP
    uint64 public lastBuybackTime;

    mapping(address => QuoteConversionRoute) public quoteConversionRoutes;

    mapping(address => uint256) public creatorFees;
    uint256 public treasuryFees;
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;
    mapping(address => uint256) public treasuryFeesQuote;
    mapping(address => uint256) public pendingBuybackQuote;

    uint256 public totalFeesCollected;
    uint256 public totalCreatorFeesAccrued;
    uint256 public totalTreasuryFeesAccrued;
    uint256 public pendingBuybackOKB;
    uint256 public totalOkbSpentOnBuybacks;
    uint256 public totalMainTokenBurned;
    uint256 public totalBuybackCallerRewardsPaid;
    uint256 public totalQuoteOkbConverted;

    error ZeroAddress();
    error OnlyFeeSource();
    error OnlyBuybackExecutor();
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
    error NothingToBuyback();
    error InvalidAmount();
    error InvalidRoute();
    error Slippage();
    error ZeroFee();
    error QuoteMismatch();
    error NoRoute();
    error OnlyWokb();
    error ZeroMinOut();
    error CooldownNotElapsed();
    error BelowBuybackThreshold();
    error TwapUnavailable();
    error PriceOutOfRange();
    error InvalidParameter();
    error QuoteRouteNotConfigured();

    event WiringLocked(address indexed factory, address indexed locker);
    event TaxRouterLocked(address indexed taxRouter);
    event BuybackExecutorUpdated(address indexed oldExecutor, address indexed newExecutor);
    event BuybackScheduleUpdated(
        uint32 cooldown, uint32 pacingWindow, uint256 minBuybackOkb, uint256 maxBuybackOkb
    );
    event BuybackCallerRewardUpdated(uint256 callerRewardOkb, uint16 callerRewardMaxBps);
    event BuybackPriceGuardUpdated(uint32 twapWindow, uint32 minTwapWindow, uint16 maxDeviationBps);
    event QuoteConversionRouteUpdated(
        address indexed quote, uint24 poolFee, uint256 minQuoteAmount, uint256 maxQuoteAmount
    );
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
    event QuoteBuybackAndBurn(address indexed quote, uint256 quoteSpent, uint256 okbOut, uint256 tokensBurned);
    event QuoteConvertedToBuyback(
        address indexed quote, address indexed caller, uint256 quoteSpent, uint256 okbAdded, uint256 callerReward
    );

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
        buybackExecutor = owner_;
    }

    function setWiring(address factory_, address locker_) external onlyOwner {
        if (wiringLocked) revert WiringAlreadyLocked();
        if (factory_ == address(0) || locker_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        locker = locker_;
        wiringLocked = true;
        emit WiringLocked(factory_, locker_);
    }

    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouterLocked) revert TaxRouterAlreadyLocked();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        taxRouterLocked = true;
        emit TaxRouterLocked(taxRouter_);
    }

    function setBuybackExecutor(address executor_) external onlyOwner {
        if (executor_ == address(0)) revert ZeroAddress();
        address old = buybackExecutor;
        buybackExecutor = executor_;
        emit BuybackExecutorUpdated(old, executor_);
    }

    /// @notice Update automatic buyback cadence, pacing window, and per-clip OKB bounds.
    function setBuybackSchedule(
        uint32 cooldown_,
        uint32 pacingWindow_,
        uint256 minBuybackOkb_,
        uint256 maxBuybackOkb_
    ) external onlyOwner {
        if (cooldown_ < MIN_COOLDOWN_BOUND || cooldown_ > MAX_COOLDOWN_BOUND) revert InvalidParameter();
        if (
            pacingWindow_ < MIN_PACING_WINDOW_BOUND || pacingWindow_ > MAX_PACING_WINDOW_BOUND
                || pacingWindow_ < cooldown_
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

    /// @notice Update the caller reward paid for permissionless buyback and quote conversion triggers.
    function setBuybackCallerReward(uint256 callerRewardOkb_, uint16 callerRewardMaxBps_) external onlyOwner {
        if (callerRewardOkb_ > MAX_CALLER_REWARD_OKB_BOUND || callerRewardMaxBps_ > MAX_CALLER_REWARD_BPS_BOUND) {
            revert InvalidParameter();
        }
        buybackCallerReward = callerRewardOkb_;
        buybackCallerRewardMaxBps = callerRewardMaxBps_;
        emit BuybackCallerRewardUpdated(callerRewardOkb_, callerRewardMaxBps_);
    }

    /// @notice Update TWAP window, warm-up minimum window, and maximum price deviation guard.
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

    /// @notice Configure or disable a direct quote/WOKB V3 pool for permissionless quote-to-buyback conversion.
    ///         Passing poolFee == 0 disables permissionless conversion for the quote.
    function setQuoteConversionRoute(address quote, uint24 poolFee, uint256 minQuoteAmount, uint256 maxQuoteAmount)
        external
        onlyOwner
    {
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        QuoteConversionRoute storage route = quoteConversionRoutes[quote];
        if (poolFee == 0) {
            route.poolFee = 0;
            route.minQuoteAmount = 0;
            route.maxQuoteAmount = 0;
            emit QuoteConversionRouteUpdated(quote, 0, 0, 0);
            return;
        }
        if (minQuoteAmount == 0 || (maxQuoteAmount != 0 && maxQuoteAmount < minQuoteAmount)) {
            revert InvalidParameter();
        }
        address pool = v3Factory.getPool(quote, wokb, poolFee);
        if (pool == address(0)) revert NoRoute();
        try IUniswapV3Pool(pool).increaseObservationCardinalityNext(DEFAULT_ORACLE_CARDINALITY) {} catch {}

        route.poolFee = poolFee;
        route.minQuoteAmount = minQuoteAmount;
        route.maxQuoteAmount = maxQuoteAmount;
        emit QuoteConversionRouteUpdated(quote, poolFee, minQuoteAmount, maxQuoteAmount);
    }

    /// @notice Accrue a collected native OKB fee. 10% treasury, 20% buyback, remainder to `feeRecipient`.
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

    /// @notice Accrue a collected ERC-20 quote fee with the same 70/10/20 split. Zero units are left unassigned.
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

    function claimCreatorFees() external nonReentrant {
        uint256 amount = creatorFees[msg.sender];
        if (amount == 0) revert NothingToClaim();
        creatorFees[msg.sender] = 0;
        emit CreatorFeesClaimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    function claimCreatorFeesQuote(address quote) external nonReentrant {
        uint256 amount = creatorFeesQuote[msg.sender][quote];
        if (amount == 0) revert NothingToClaim();
        creatorFeesQuote[msg.sender][quote] = 0;
        emit CreatorQuoteFeesClaimed(msg.sender, quote, amount);
        IERC20(quote).safeTransfer(msg.sender, amount);
    }

    /// @notice Permissionless sweep of accrued native OKB treasury fees strictly to the immutable platformTreasury.
    function claimTreasuryFees() external nonReentrant {
        uint256 amount = treasuryFees;
        if (amount == 0) revert NothingToClaim();
        treasuryFees = 0;
        emit TreasuryFeesClaimed(platformTreasury, amount);
        (bool ok,) = platformTreasury.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    /// @notice Permissionless sweep of accrued ERC-20 quote treasury fees strictly to the immutable platformTreasury.
    function claimTreasuryFeesQuote(address quote) external nonReentrant {
        uint256 amount = treasuryFeesQuote[quote];
        if (amount == 0) revert NothingToClaim();
        treasuryFeesQuote[quote] = 0;
        emit TreasuryQuoteFeesClaimed(platformTreasury, quote, amount);
        IERC20(quote).safeTransfer(platformTreasury, amount);
    }

    function setAndLockMainToken(address _mainToken) external onlyOwner {
        if (mainTokenLocked) revert MainTokenAlreadyLocked();
        if (!wiringLocked) revert WiringIncomplete();
        if (_mainToken == address(0)) revert ZeroAddress();
        if (!factory.isLaunchToken(_mainToken)) revert InvalidMainToken();
        if (factory.quoteOf(_mainToken) != wokb) revert QuoteMismatch();
        mainToken = _mainToken;
        mainTokenLocked = true;
        emit MainTokenLocked(_mainToken);

        // Best-effort oracle cardinality expansion so a 30-minute TWAP fits on active pools.
        if (address(v3Factory).code.length > 0) {
            try v3Factory.getPool(wokb, _mainToken, POOL_FEE) returns (address pool) {
                if (pool != address(0) && pool.code.length > 0) {
                    try IUniswapV3Pool(pool).increaseObservationCardinalityNext(DEFAULT_ORACLE_CARDINALITY) {} catch {}
                }
            } catch {}
        }
    }

    /// @notice Permissionlessly expand the mainToken/WOKB pool oracle observation slots.
    function growMainPoolOracle(uint16 targetCardinality) external {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        address pool = v3Factory.getPool(wokb, mainToken, POOL_FEE);
        if (pool == address(0)) revert NoRoute();
        IUniswapV3Pool(pool).increaseObservationCardinalityNext(targetCardinality);
    }

    /// @notice Preview the next paced OKB buyback clip (0 if below minBuybackOkb).
    function nextBuybackAmount() public view returns (uint256) {
        uint256 pending = pendingBuybackOKB;
        if (pending < minBuybackOkb) return 0;
        uint256 intervals = uint256(buybackPacingWindow) / uint256(buybackCooldown);
        if (intervals == 0) intervals = 1;
        uint256 clip = pending / intervals;
        if (clip < minBuybackOkb) clip = minBuybackOkb;
        if (clip > maxBuybackOkb) clip = maxBuybackOkb;
        if (clip > pending) clip = pending;
        return clip;
    }

    /// @notice Check whether pokeBuyback() can execute right now.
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
        (uint160 twapSqrtPriceX96, bool ok) = _readPoolTwapSqrtPrice(pool);
        if (!ok) return (false, clipAmount, block.timestamp);

        bool zeroForOne = wokb < mainToken;
        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(twapSqrtPriceX96, zeroForOne, buybackMaxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        bool inRange = zeroForOne ? spotSqrtPriceX96 > sqrtPriceLimitX96 : spotSqrtPriceX96 < sqrtPriceLimitX96;
        return (inRange, clipAmount, block.timestamp);
    }

    /// @notice Permissionless TWAP-guarded buyback and burn of the locked main token.
    ///         Uses sqrtPriceLimitX96 derived from the pool's TWAP so partial fills stay within the
    ///         allowed deviation band and any unspent OKB remains in pendingBuybackOKB.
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

        (uint160 twapSqrtPriceX96, bool ok) = _readPoolTwapSqrtPrice(pool);
        if (!ok) revert TwapUnavailable();

        bool zeroForOne = wokb < mainToken;
        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(twapSqrtPriceX96, zeroForOne, buybackMaxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (zeroForOne ? spotSqrtPriceX96 <= sqrtPriceLimitX96 : spotSqrtPriceX96 >= sqrtPriceLimitX96) {
            revert PriceOutOfRange();
        }

        uint256 maxReward = _computeCallerReward(targetClip);
        uint256 swapAmount = targetClip - maxReward;
        if (swapAmount == 0) revert InvalidAmount();

        pendingBuybackOKB -= targetClip;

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

        uint256 wokbAfter = IERC20(wokb).balanceOf(address(this));
        okbSpent = wokbBefore - wokbAfter;
        tokensBurned = IERC20(mainToken).balanceOf(address(this)) - mainBefore;
        if (okbSpent == 0 || tokensBurned == 0) revert Slippage();

        uint256 minOut = _minOutFromTwap(okbSpent, twapSqrtPriceX96, zeroForOne, POOL_FEE, buybackMaxDeviationBps);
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

    /// @notice Permissionlessly convert a pending ERC-20 quote buyback reserve into native OKB along
    ///         an owner-configured direct quote/WOKB V3 pool, guarded by TWAP and sqrtPriceLimitX96.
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

        address pool = v3Factory.getPool(quote, wokb, poolFee);
        if (pool == address(0)) revert NoRoute();

        (uint160 twapSqrtPriceX96, bool ok) = _readPoolTwapSqrtPrice(pool);
        if (!ok) revert TwapUnavailable();

        bool zeroForOne = quote < wokb;
        uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(twapSqrtPriceX96, zeroForOne, buybackMaxDeviationBps);
        (uint160 spotSqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (zeroForOne ? spotSqrtPriceX96 <= sqrtPriceLimitX96 : spotSqrtPriceX96 >= sqrtPriceLimitX96) {
            revert PriceOutOfRange();
        }

        uint256 quoteBefore = IERC20(quote).balanceOf(address(this));
        uint256 wokbBefore = IERC20(wokb).balanceOf(address(this));
        IERC20(quote).forceApprove(address(swapRouter), targetQuote);

        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: quote,
                tokenOut: wokb,
                fee: poolFee,
                recipient: address(this),
                amountIn: targetQuote,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: sqrtPriceLimitX96
            })
        );
        IERC20(quote).forceApprove(address(swapRouter), 0);

        quoteSpent = quoteBefore - IERC20(quote).balanceOf(address(this));
        uint256 wokbReceived = IERC20(wokb).balanceOf(address(this)) - wokbBefore;
        if (quoteSpent == 0 || wokbReceived == 0) revert Slippage();

        uint256 minWokbOut = _minOutFromTwap(quoteSpent, twapSqrtPriceX96, zeroForOne, poolFee, buybackMaxDeviationBps);
        if (wokbReceived < minWokbOut) revert Slippage();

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

    /// @notice Executor-only fallback buyback of the locked main token through canonical Uniswap V3, then burn.
    function executeBuybackAndBurn(uint256 amountIn, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 tokensBurned)
    {
        if (msg.sender != buybackExecutor) revert OnlyBuybackExecutor();
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (amountIn == 0) revert InvalidAmount();
        if (minTokensOut == 0) revert ZeroMinOut();
        uint256 pending = pendingBuybackOKB;
        if (pending == 0) revert NothingToBuyback();
        if (amountIn > pending) revert InvalidAmount();
        pendingBuybackOKB = pending - amountIn;
        tokensBurned = _buyMainAndBurn(amountIn, minTokensOut);
    }

    /// @notice Executor-only conversion of a pending ERC-20 buyback balance to WOKB along an explicit V3 path,
    ///         then buy and burn the locked main token with nonzero minimums on both legs.
    function executeBuybackAndBurnQuote(
        address quote,
        uint256 amountIn,
        bytes calldata path,
        uint256 minWokbOut,
        uint256 minTokensOut
    ) external nonReentrant returns (uint256 tokensBurned) {
        if (msg.sender != buybackExecutor) revert OnlyBuybackExecutor();
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (amountIn == 0) revert InvalidAmount();
        if (minWokbOut == 0 || minTokensOut == 0) revert ZeroMinOut();
        uint256 pending = pendingBuybackQuote[quote];
        if (pending == 0) revert NothingToBuyback();
        if (amountIn > pending) revert InvalidAmount();

        _validateQuoteToWokbPath(quote, path);

        pendingBuybackQuote[quote] = pending - amountIn;

        uint256 wokbBefore = IERC20(wokb).balanceOf(address(this));
        IERC20(quote).forceApprove(address(swapRouter), amountIn);
        uint256 wokbOut = swapRouter.exactInput(
            ISwapRouter02.ExactInputParams({
                path: path,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minWokbOut
            })
        );
        IERC20(quote).forceApprove(address(swapRouter), 0);

        uint256 wokbReceived = IERC20(wokb).balanceOf(address(this)) - wokbBefore;
        if (wokbOut < minWokbOut || wokbReceived < minWokbOut) revert Slippage();

        IWOKB(wokb).withdraw(wokbReceived);
        tokensBurned = _buyMainAndBurn(wokbReceived, minTokensOut);
        emit QuoteBuybackAndBurn(quote, amountIn, wokbReceived, tokensBurned);
    }

    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)
    {
        treasuryShare = (feeAmount * TREASURY_BPS) / BPS_DENOMINATOR;
        buybackShare = (feeAmount * BUYBACK_BPS) / BPS_DENOMINATOR;
        creatorShare = feeAmount - treasuryShare - buybackShare;
    }

    function _buyMainAndBurn(uint256 amount, uint256 minTokensOut) internal returns (uint256 tokensBurned) {
        IWOKB(wokb).deposit{value: amount}();
        uint256 mainBefore = IERC20(mainToken).balanceOf(address(this));
        IERC20(wokb).forceApprove(address(swapRouter), amount);

        uint256 reportedOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: wokb,
                tokenOut: mainToken,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: amount,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(wokb).forceApprove(address(swapRouter), 0);
        tokensBurned = IERC20(mainToken).balanceOf(address(this)) - mainBefore;
        if (reportedOut < minTokensOut || tokensBurned < minTokensOut) revert Slippage();

        IERC20(mainToken).safeTransfer(BURN_ADDRESS, tokensBurned);

        totalOkbSpentOnBuybacks += amount;
        totalMainTokenBurned += tokensBurned;
        emit BuybackAndBurn(amount, tokensBurned);
    }

    function _computeCallerReward(uint256 okbAmount) internal view returns (uint256) {
        uint256 flat = buybackCallerReward;
        if (flat == 0 || buybackCallerRewardMaxBps == 0) return 0;
        uint256 pctCap = (okbAmount * uint256(buybackCallerRewardMaxBps)) / BPS_DENOMINATOR;
        return flat < pctCap ? flat : pctCap;
    }

    function _readPoolTwapSqrtPrice(address pool) internal view returns (uint160 twapSqrtPriceX96, bool ok) {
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

        uint32 window = availableAge < buybackTwapWindow ? availableAge : buybackTwapWindow;

        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = window;
        secondsAgos[1] = 0;

        try IUniswapV3Pool(pool).observe(secondsAgos) returns (
            int56[] memory tickCumulatives,
            uint160[] memory
        ) {
            if (tickCumulatives.length < 2) return (0, false);
            int56 tickDelta = tickCumulatives[1] - tickCumulatives[0];
            int56 w = int56(uint56(window));
            int24 twapTick = int24(tickDelta / w);
            if (tickDelta < 0 && (tickDelta % w != 0)) {
                twapTick--;
            }
            return (LaunchMath.getSqrtRatioAtTick(twapTick), true);
        } catch {
            return (0, false);
        }
    }

    function _computeSqrtPriceLimit(uint160 twapSqrtPriceX96, bool zeroForOne, uint16 maxDeviationBps)
        internal
        pure
        returns (uint160)
    {
        // sqrt((BPS_DENOMINATOR - maxDeviationBps) / BPS_DENOMINATOR) scaled by 1e9, rounded up so the
        // price limit sits strictly inside the maxDeviationBps band.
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

    function _validateQuoteToWokbPath(address quote, bytes calldata path) internal view {
        uint256 len = path.length;
        // 1 to 3 hops: 20 + 23*1 = 43, 20 + 23*2 = 66, 20 + 23*3 = 89
        if (len < 43 || len > 89 || (len - 20) % 23 != 0) revert InvalidRoute();
        address firstToken = address(bytes20(path[0:20]));
        address lastToken = address(bytes20(path[len - 20:len]));
        if (firstToken != quote || lastToken != wokb) revert InvalidRoute();

        uint256 offset = 0;
        while (offset + 43 <= len) {
            address tokenA = address(bytes20(path[offset:offset + 20]));
            uint24 fee = uint24(bytes3(path[offset + 20:offset + 23]));
            address tokenB = address(bytes20(path[offset + 23:offset + 43]));
            if (tokenA == address(0) || tokenB == address(0) || tokenA == tokenB || fee == 0) {
                revert InvalidRoute();
            }
            if (v3Factory.getPool(tokenA, tokenB, fee) == address(0)) {
                revert NoRoute();
            }
            offset += 23;
        }
    }

    /// @notice Accept native OKB solely from WOKB unwraps during buybacks and ERC-20 quote conversions.
    receive() external payable {
        if (msg.sender != wokb) revert OnlyWokb();
    }
}
