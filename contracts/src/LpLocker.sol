// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {IHolderDividendFactory} from "./interfaces/IHolderDividendFactory.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "./interfaces/uniswap/IUniswapV3.sol";
import {LaunchMath} from "./libraries/LaunchMath.sol";

interface IHolderDividendPoolNotify {
    /// @notice Tells a dividend pool that parked token fees were released, so its share streams out over time.
    /// @dev Only LpLocker calls this.
    /// @param amount Dividend share of the released parked-fee proceeds.
    /// @dev Reverts with OnlyLpLocker for other callers, if the dividend factory lookup fails, or if adding to
    ///      pendingParkedNotification overflows.
    function notifyParkedRelease(uint256 amount) external;
}

/// @title LpLocker
/// @notice Forever-locked Uniswap V3 LP vault. Positions cannot be withdrawn, decreased, or transferred.
contract LpLocker is Ownable2Step, ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Preferred TWAP window in seconds, 300, used for the price limit on token-side fee swaps.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant TWAP_WINDOW = 300;
    /// @notice Shortest TWAP window in seconds, 60, accepted when 300 seconds of history is not available.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant MIN_TWAP_WINDOW = 60;
    /// @notice Largest discount from the TWAP price allowed on token-side fee swaps, 500 bps (5%).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_SLIPPAGE_BPS = 500;
    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    /// @notice Uniswap V3 position manager that holds the locked LP NFTs.
    /// @dev Anyone can call. Never reverts.
    INonfungiblePositionManager public immutable positionManager;
    /// @notice Wrapped OKB.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;
    /// @notice Uniswap V3 SwapRouter02 used to swap token-side fees into the quote asset.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;
    /// @notice FeeRouter that receives collected fees and splits them 70/10/20.
    /// @dev Anyone can call. Never reverts.
    IFeeRouter public immutable feeRouter;

    /// @notice DirectLaunchFactory wired to this locker.
    /// @dev Anyone can call. Never reverts.
    IDirectLaunchFactory public factory;
    /// @notice Whether `setFactory` has been called. Once true, the factory can never change.
    /// @dev Anyone can call. Never reverts.
    bool public factoryLocked;

    /// @notice Locked LP NFT id for a launch token, or 0 if none.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public positionOf;
    /// @notice Launch token for a locked LP NFT id, or zero if the id is not locked here.
    /// @dev Anyone can call. Never reverts.
    mapping(uint256 => address) public tokenOfPosition;
    /// @notice Token-side fees collected but not yet swapped, parked because the swap could not fully run within the TWAP price limit.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public pendingTokenFees;

    /// @notice Total WOKB-side fees collected from WOKB-quoted positions.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalWokbFeesCollected;
    /// @notice Total token-side fees collected from locked positions.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalTokenFeesCollected;
    /// @notice Total token-side fees swapped into the quote asset.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalTokenFeesSwapped;

    error ZeroAddress();
    error FactoryAlreadySet();
    error OnlyFactory();
    error UnknownToken();
    error UnexpectedNft();
    error NothingToCollect();
    error Slippage();
    error TwapUnavailable();
    error OnlyAuthorizedCollector();
    error InvalidAmount();
    error ZeroMinOut();
    error OnlySelf();

    event FactorySet(address indexed factory);
    event PositionLocked(address indexed token, uint256 indexed tokenId);
    event FeesCollected(
        address indexed token,
        uint256 indexed tokenId,
        uint256 wokbFees,
        uint256 tokenFees,
        uint256 tokenFeesSwappedToWokb,
        uint256 routedOkb
    );
    event QuoteFeesCollected(
        address indexed token, address indexed quote, uint256 quoteFees, uint256 tokenFees, uint256 routedQuote
    );
    event TokenFeesPending(address indexed token, uint256 amount);
    event PendingTokenFeesSwapped(address indexed token, address indexed quote, uint256 amountIn, uint256 quoteOut);

    /// @notice Sets the owner, position manager, WOKB, swap router and fee router used by the liquidity locker.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with OwnableInvalidOwner if owner_ is zero, or ZeroAddress if any other address argument is zero.
    constructor(address owner_, address positionManager_, address wokb_, address swapRouter_, address feeRouter_)
        Ownable(owner_)
    {
        if (
            positionManager_ == address(0) || wokb_ == address(0) || swapRouter_ == address(0) || feeRouter_ == address(0)
        ) revert ZeroAddress();
        positionManager = INonfungiblePositionManager(positionManager_);
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        feeRouter = IFeeRouter(feeRouter_);
    }

    /// @notice Sets the DirectLaunchFactory once and locks it.
    /// @dev Only the owner can call. Can be called only once.
    /// @param factory_ DirectLaunchFactory address.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, `FactoryAlreadySet` if the
    ///      factory is already locked, and `ZeroAddress` if `factory_` is zero.
    function setFactory(address factory_) external onlyOwner {
        if (factoryLocked) revert FactoryAlreadySet();
        if (factory_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        factoryLocked = true;
        emit FactorySet(factory_);
    }

    /// @notice Accepts an LP NFT only when the position manager sends it on behalf of the wired factory.
    /// @dev Called by the Uniswap V3 position manager during a safe transfer.
    /// @param operator Address that started the transfer. Must be the factory.
    /// @param from Previous owner. Must be the factory or zero (mint).
    /// @return The ERC-721 receiver selector.
    /// @dev Reverts with `UnexpectedNft` if the caller is not the position manager, the factory is not set, or the
    ///      operator or previous owner is not the factory.
    function onERC721Received(address operator, address from, uint256, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(positionManager)) revert UnexpectedNft();
        if (!factoryLocked) revert UnexpectedNft();
        if (operator != address(factory) || (from != address(0) && from != address(factory))) {
            revert UnexpectedNft();
        }
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @notice Records a freshly minted LP NFT that the factory sent here. The NFT stays locked forever.
    /// @dev Only the wired factory can call.
    /// @param token Launch token the position belongs to.
    /// @param tokenId LP NFT id held by this locker.
    /// @dev Reverts with `OnlyFactory` if the caller is not the factory, `ZeroAddress` if `token` is zero, and
    ///      `UnexpectedNft` if this locker does not own the NFT, the token or NFT is already recorded, or the
    ///      position is not the token's 1% pool with its quote asset or has no liquidity.
    function lockPosition(address token, uint256 tokenId) external {
        if (msg.sender != address(factory)) revert OnlyFactory();
        if (token == address(0)) revert ZeroAddress();
        if (positionManager.ownerOf(tokenId) != address(this)) revert UnexpectedNft();
        if (positionOf[token] != 0 || tokenOfPosition[tokenId] != address(0)) revert UnexpectedNft();
        (
            ,
            ,
            address token0,
            address token1,
            uint24 fee,
            ,
            ,
            uint128 liquidity,
            ,
            ,
            ,

        ) = positionManager.positions(tokenId);
        address quote = factory.quoteOf(token);
        if (quote == address(0)) quote = wokb;
        bool paired = (token0 == token && token1 == quote) || (token1 == token && token0 == quote);
        if (!paired || fee != POOL_FEE || liquidity == 0) revert UnexpectedNft();
        positionOf[token] = tokenId;
        tokenOfPosition[tokenId] = token;
        emit PositionLocked(token, tokenId);
    }

    /// @notice Collects accrued swap fees for a launch token. Same as `collectFees(tokenId)` for that token's position.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    /// @param token Launch token whose locked position is collected.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts with `UnknownToken` if the token has no locked position. See `collectFees(uint256)` for other reverts.
    function collectFeesForToken(address token) external returns (uint256 routedOkb) {
        uint256 tokenId = positionOf[token];
        if (tokenId == 0) revert UnknownToken();
        return _collectFees(tokenId, 0);
    }

    /// @notice Same as `collectFeesForToken(address)`, with a minimum quote output for the token-side fee swap.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    /// @param token Launch token whose locked position is collected.
    /// @param minQuoteOut Minimum quote amount for the token-side fee swap.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts with `UnknownToken` if the token has no locked position. See `collectFees(uint256,uint256)` for other reverts.
    function collectFeesForToken(address token, uint256 minQuoteOut) external returns (uint256 routedOkb) {
        uint256 tokenId = positionOf[token];
        if (tokenId == 0) revert UnknownToken();
        return _collectFees(tokenId, minQuoteOut);
    }

    /// @notice Collects accrued 1% swap fees from a locked position, swaps token-side fees into the quote asset up to
    ///         the TWAP price limit, parks any unsold token fees, and routes the quote proceeds to FeeRouter.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    ///      If no TWAP is available, token-side fees are parked instead of swapped.
    /// @param tokenId Locked LP NFT id.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts with `UnknownToken` if the id is not locked here, `OnlyAuthorizedCollector` if the token has
    ///      dividends and the caller is not its dividend pool, and `NothingToCollect` if there are no fees.
    function collectFees(uint256 tokenId) public returns (uint256 routedOkb) {
        return _collectFees(tokenId, 0);
    }

    /// @notice Same as `collectFees(tokenId)`, but the token-side fee swap must return at least `minQuoteOut`.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    ///      If no TWAP is available, token-side fees are parked unless the owner passes a nonzero minimum, in which
    ///      case the owner can swap without a TWAP limit.
    /// @param tokenId Locked LP NFT id.
    /// @param minQuoteOut Minimum quote amount for the token-side fee swap. If the swap fails, the call reverts.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts with `UnknownToken` if the id is not locked here, `OnlyAuthorizedCollector` if the token has
    ///      dividends and the caller is not its dividend pool, `NothingToCollect` if there are no fees,
    ///      `TwapUnavailable` if no TWAP is available, `minQuoteOut` is nonzero, and the caller is not the owner,
    ///      and `Slippage` if the swap fails or returns less than `minQuoteOut`.
    function collectFees(uint256 tokenId, uint256 minQuoteOut) public returns (uint256 routedOkb) {
        return _collectFees(tokenId, minQuoteOut);
    }

    /// @notice Swap parked token-side fees in chunks and route the quote proceeds through FeeRouter.
    /// @dev Callable by the contract owner or the token's creator. Also callable by the token's dividend pool for
    ///      dividend tokens, or by its fee recipient otherwise.
    ///      When TWAP is available, passes a TWAP-derived sqrtPriceLimitX96 so Uniswap V3 swaps only what fits
    ///      within the 5% TWAP slippage band and leaves any unspent remainder parked in pendingTokenFees, while
    ///      enforcing max(minQuoteOut, twapMinForSpent). When TWAP is unavailable, only owner() may call this
    ///      function; non-owners revert TwapUnavailable(). On dividend tokens, notifies HolderDividendPool so
    ///      released parked fees stream gradually over PARKED_STREAM_DURATION instead of being sniped in one round.
    /// @param token Launch token whose parked fees to swap.
    /// @param amountIn Maximum token amount to swap (1..pendingTokenFees[token]).
    /// @param minQuoteOut Explicit minimum quote output required (must be > 0).
    /// @return quoteOut Quote asset routed to FeeRouter.
    /// @dev Reverts with UnknownToken if the token has no locked position, OnlyAuthorizedCollector for an unauthorized
    ///      caller, NothingToCollect if no token fees are parked, InvalidAmount if amountIn is zero or exceeds the
    ///      parked amount, and ZeroMinOut if minQuoteOut is zero.
    /// @dev Also reverts with Slippage if the swap fails or returns too little, if unwrapping or routing fees fails, or
    ///      with ReentrancyGuardReentrantCall on reentry. A failed dividend pool notification is ignored.
    function swapPendingTokenFees(address token, uint256 amountIn, uint256 minQuoteOut)
        external
        nonReentrant
        returns (uint256 quoteOut)
    {
        if (positionOf[token] == 0) revert UnknownToken();
        if (!_isAuthorizedCollector(token, msg.sender)) revert OnlyAuthorizedCollector();
        uint256 pending = pendingTokenFees[token];
        if (pending == 0) revert NothingToCollect();
        if (amountIn == 0 || amountIn > pending) revert InvalidAmount();
        if (minQuoteOut == 0) revert ZeroMinOut();

        address quote = factory.quoteOf(token);
        if (quote == address(0)) quote = wokb;

        (uint160 twapSqrtPriceX96, bool twapAvailable) = _twapInfo(token, quote);
        uint256 spent;
        if (!twapAvailable) {
            if (msg.sender != owner()) revert TwapUnavailable();
            (spent, quoteOut) = _swapTokenFees(token, quote, amountIn, minQuoteOut, 0, 0, true);
        } else {
            uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(twapSqrtPriceX96, token < quote);
            (spent, quoteOut) =
                _swapTokenFees(token, quote, amountIn, minQuoteOut, twapSqrtPriceX96, sqrtPriceLimitX96, true);
        }

        pendingTokenFees[token] = pending - spent;
        totalTokenFeesSwapped += spent;

        address divPool = _dividendPoolOf(token);
        uint256 divCreditBefore = divPool != address(0) ? _feeRouterCredit(divPool, quote) : 0;
        if (quote == wokb) {
            uint256 wokbBalance = IERC20(wokb).balanceOf(address(this));
            uint256 nativeBefore = address(this).balance;
            if (wokbBalance > 0) {
                IWOKB(wokb).withdraw(wokbBalance);
            }
            uint256 routedOkb = address(this).balance - nativeBefore;
            if (routedOkb > 0) {
                feeRouter.routeFee{value: routedOkb}(token, factory.feeRecipientOf(token));
            }
            quoteOut = routedOkb;
        } else {
            // If the quote is itself a launch token, its own parked fees also sit here and are not part of this sale.
            uint256 routedQuote = IERC20(quote).balanceOf(address(this)) - pendingTokenFees[quote];
            if (routedQuote > 0) {
                IERC20(quote).forceApprove(address(feeRouter), routedQuote);
                feeRouter.routeFeeToken(token, factory.feeRecipientOf(token), quote, routedQuote);
            }
            quoteOut = routedQuote;
        }

        if (divPool != address(0) && quoteOut > 0) {
            uint256 divCreditAfter = _feeRouterCredit(divPool, quote);
            uint256 parkedDivShare = divCreditAfter > divCreditBefore ? divCreditAfter - divCreditBefore : 0;
            if (parkedDivShare > 0) {
                try IHolderDividendPoolNotify(divPool).notifyParkedRelease(parkedDivShare) {} catch {}
            }
        }

        emit PendingTokenFeesSwapped(token, quote, spent, quoteOut);
    }

    /// @notice Internal self-call used to execute a TWAP-guarded single-hop V3 swap atomically so failures
    ///         roll back cleanly without blocking quote-side fee routing.
    /// @dev Callable only by this contract via try/catch; reverts OnlySelf() for any external caller and
    ///      Slippage() if spent == 0, quoteOut == 0, quoteOut < twapMinForSpent, or quoteOut < minQuoteOut.
    function executeGuardedSwap(
        address token,
        address quote,
        uint256 amount,
        uint256 minQuoteOut,
        uint160 twapSqrtPriceX96,
        uint160 sqrtPriceLimitX96
    ) external returns (uint256 spent, uint256 quoteOut) {
        if (msg.sender != address(this)) revert OnlySelf();

        uint256 inBefore = IERC20(token).balanceOf(address(this));
        uint256 outBefore = IERC20(quote).balanceOf(address(this));

        IERC20(token).forceApprove(address(swapRouter), amount);
        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: quote,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: amount,
                amountOutMinimum: minQuoteOut > 0 ? minQuoteOut : 1,
                sqrtPriceLimitX96: sqrtPriceLimitX96
            })
        );
        IERC20(token).forceApprove(address(swapRouter), 0);

        spent = inBefore - IERC20(token).balanceOf(address(this));
        quoteOut = IERC20(quote).balanceOf(address(this)) - outBefore;
        if (spent == 0 || quoteOut == 0) revert Slippage();

        if (twapSqrtPriceX96 != 0) {
            uint256 twapMin = _twapMinFromSqrtPrice(spent, twapSqrtPriceX96, token < quote);
            if (quoteOut < twapMin) revert Slippage();
        }
        if (minQuoteOut > 0 && quoteOut < minQuoteOut) revert Slippage();
    }

    function _collectFees(uint256 tokenId, uint256 minQuoteOut) internal nonReentrant returns (uint256 routedOkb) {
        address token = tokenOfPosition[tokenId];
        if (token == address(0)) revert UnknownToken();
        address divPool = _dividendPoolOf(token);
        if (divPool != address(0) && msg.sender != divPool) revert OnlyAuthorizedCollector();
        address quote = factory.quoteOf(token);
        if (quote == address(0)) quote = wokb;

        (uint256 amount0, uint256 amount1) = positionManager.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        uint256 quoteFees = quote == _token0(tokenId) ? amount0 : amount1;
        uint256 newlyCollectedTokenFees = quote == _token0(tokenId) ? amount1 : amount0;
        uint256 previouslyParked = pendingTokenFees[token];
        uint256 tokenFees = newlyCollectedTokenFees + previouslyParked;
        pendingTokenFees[token] = 0;

        if (quoteFees == 0 && tokenFees == 0) revert NothingToCollect();

        totalTokenFeesCollected += newlyCollectedTokenFees;

        uint256 spent = 0;
        uint256 swapped = 0;
        if (tokenFees > 0) {
            (uint160 twapSqrtPriceX96, bool twapAvailable) = _twapInfo(token, quote);
            if (!twapAvailable) {
                if (minQuoteOut > 0) {
                    if (msg.sender != owner()) revert TwapUnavailable();
                    (spent, swapped) = _swapTokenFees(token, quote, tokenFees, minQuoteOut, 0, 0, true);
                }
            } else {
                uint160 sqrtPriceLimitX96 = _computeSqrtPriceLimit(twapSqrtPriceX96, token < quote);
                (spent, swapped) = _swapTokenFees(
                    token, quote, tokenFees, minQuoteOut, twapSqrtPriceX96, sqrtPriceLimitX96, minQuoteOut > 0
                );
            }
            uint256 unspent = tokenFees - spent;
            if (unspent > 0) {
                pendingTokenFees[token] = unspent;
                emit TokenFeesPending(token, unspent);
            }
            if (spent > 0) {
                totalTokenFeesSwapped += spent;
            }
        }

        uint256 divCreditBefore = divPool != address(0) ? _feeRouterCredit(divPool, quote) : 0;
        uint256 routedAmount;
        if (quote == wokb) {
            totalWokbFeesCollected += quoteFees;
            uint256 wokbBalance = IERC20(wokb).balanceOf(address(this));
            uint256 nativeBefore = address(this).balance;
            if (wokbBalance > 0) {
                IWOKB(wokb).withdraw(wokbBalance);
            }
            routedOkb = address(this).balance - nativeBefore;
            if (routedOkb > 0) {
                feeRouter.routeFee{value: routedOkb}(token, factory.feeRecipientOf(token));
            }
            routedAmount = routedOkb;
            emit FeesCollected(token, tokenId, quoteFees, tokenFees, swapped, routedOkb);
        } else {
            // If the quote is itself a launch token, its own parked fees also sit here and are not part of this sale.
            uint256 routedQuote = IERC20(quote).balanceOf(address(this)) - pendingTokenFees[quote];
            if (routedQuote > 0) {
                IERC20(quote).forceApprove(address(feeRouter), routedQuote);
                feeRouter.routeFeeToken(token, factory.feeRecipientOf(token), quote, routedQuote);
            }
            routedAmount = routedQuote;
            emit QuoteFeesCollected(token, quote, quoteFees, tokenFees, routedQuote);
            routedOkb = 0;
        }

        if (divPool != address(0) && previouslyParked > 0 && spent > 0 && swapped > 0 && routedAmount > 0) {
            // Attribute swapped tokens to previously parked fees first so a late buyer cannot dilute
            // parked-fee streaming with a small new trade, and bound notification strictly by the exact
            // FeeRouter credit delta so pendingParkedNotification can never overshoot or drift.
            uint256 divCreditAfter = _feeRouterCredit(divPool, quote);
            uint256 divCredited = divCreditAfter > divCreditBefore ? divCreditAfter - divCreditBefore : 0;
            if (divCredited > 0) {
                uint256 parkedSpent = spent < previouslyParked ? spent : previouslyParked;
                uint256 parkedQuote = Math.mulDiv(swapped, parkedSpent, spent);
                if (parkedQuote > routedAmount) parkedQuote = routedAmount;
                uint256 parkedDivShare = Math.mulDiv(divCredited, parkedQuote, routedAmount);
                if (parkedDivShare > 0) {
                    try IHolderDividendPoolNotify(divPool).notifyParkedRelease(parkedDivShare) {} catch {}
                }
            }
        }
    }

    function _isAuthorizedCollector(address token, address caller) internal view returns (bool) {
        address divPool = _dividendPoolOf(token);
        if (divPool != address(0)) {
            return caller == divPool || caller == owner() || caller == factory.creatorOf(token);
        }
        if (caller == owner()) return true;
        if (caller == factory.feeRecipientOf(token)) return true;
        if (caller == factory.creatorOf(token)) return true;
        return false;
    }

    /// @dev Returns the token's HolderDividendPool when Holder Dividends are enabled, or address(0) otherwise.
    function _dividendPoolOf(address token) internal view returns (address) {
        if (!factoryLocked) return address(0);
        try factory.dividendFactory() returns (address divFactory) {
            if (divFactory == address(0)) return address(0);
            address pool = IHolderDividendFactory(divFactory).poolOf(token);
            if (pool != address(0) && factory.feeRecipientOf(token) == pool) {
                return pool;
            }
        } catch {}
        return address(0);
    }

    /// @notice Read the Uniswap V3 TWAP sqrtPriceX96 over the available oracle window clamped to
    ///         [MIN_TWAP_WINDOW, TWAP_WINDOW].
    /// @dev Returns (0, false) if the pool is unavailable or lacks at least MIN_TWAP_WINDOW of history.
    function _twapInfo(address token, address quote)
        internal
        view
        returns (uint160 twapSqrtPriceX96, bool twapAvailable)
    {
        address v3FactoryAddr = feeRouter.v3Factory();
        if (v3FactoryAddr == address(0)) return (0, false);
        address pool = IUniswapV3Factory(v3FactoryAddr).getPool(token, quote, POOL_FEE);
        if (pool == address(0)) return (0, false);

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
        if (availableAge < MIN_TWAP_WINDOW) return (0, false);

        uint32 window = availableAge < TWAP_WINDOW ? availableAge : TWAP_WINDOW;

        uint32[] memory secondsAgos = new uint32[](7);
        secondsAgos[0] = window;
        secondsAgos[1] = MIN_TWAP_WINDOW;
        secondsAgos[2] = 30;
        secondsAgos[3] = 10;
        secondsAgos[4] = 3;
        secondsAgos[5] = 1;

        try IUniswapV3Pool(pool).observe(secondsAgos) returns (
            int56[] memory tickCumulatives,
            uint160[] memory
        ) {
            if (tickCumulatives.length < 7) return (0, false);
            // Use whichever average values the launch token highest: the long one, or any slice of the last 60 seconds.
            // The slices cover the minute without gaps, so a price that just rose still counts, and a dump has to be
            // held through every slice, not just across one block, before it can lower the floor.
            uint160 best = _sqrtFromCumulative(tickCumulatives[6] - tickCumulatives[0], window);
            bool tokenIsToken0 = token < quote;
            for (uint256 i = 1; i < 6; ++i) {
                uint160 slice = _sqrtFromCumulative(
                    tickCumulatives[i + 1] - tickCumulatives[i], secondsAgos[i] - secondsAgos[i + 1]
                );
                if (tokenIsToken0 ? slice > best : slice < best) best = slice;
            }
            return (best, true);
        } catch {
            return (0, false);
        }
    }

    /// @dev Average price over `window` seconds from a tick-cumulative delta, rounding the tick toward negative infinity.
    function _sqrtFromCumulative(int56 tickDelta, uint32 window) internal pure returns (uint160) {
        int56 w = int56(uint56(window));
        int24 twapTick = int24(tickDelta / w);
        if (tickDelta < 0 && (tickDelta % w != 0)) {
            twapTick--;
        }
        return LaunchMath.getSqrtRatioAtTick(twapTick);
    }

    function _quoteFromSqrtPrice(uint256 amountIn, uint160 sqrtPriceX96, bool tokenIsToken0)
        internal
        pure
        returns (uint256)
    {
        uint256 sp = uint256(sqrtPriceX96);
        if (sp == 0) return 0;
        if (tokenIsToken0) {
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

    function _twapMinFromSqrtPrice(uint256 amountIn, uint160 twapSqrtPriceX96, bool tokenIsToken0)
        internal
        pure
        returns (uint256)
    {
        // The pool takes its fee from the input, so the floor must be based on the amount actually swapped.
        uint256 amountInAfterFee = Math.mulDiv(amountIn, 1_000_000 - uint256(POOL_FEE), 1_000_000);
        uint256 expectedQuoteOut = _quoteFromSqrtPrice(amountInAfterFee, twapSqrtPriceX96, tokenIsToken0);
        return (expectedQuoteOut * (BPS_DENOMINATOR - MAX_SLIPPAGE_BPS)) / BPS_DENOMINATOR;
    }

    function _computeSqrtPriceLimit(uint160 twapSqrtPriceX96, bool zeroForOne) internal pure returns (uint160) {
        uint256 sqrtFactor =
            Math.sqrt(Math.mulDiv(BPS_DENOMINATOR - MAX_SLIPPAGE_BPS, 1e18, BPS_DENOMINATOR)) + 1;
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

    function _feeRouterCredit(address recipient, address quote) internal view returns (uint256) {
        return quote == wokb
            ? feeRouter.creatorFees(recipient)
            : feeRouter.creatorFeesQuote(recipient, quote);
    }

    function _swapTokenFees(
        address token,
        address quote,
        uint256 amount,
        uint256 minQuoteOut,
        uint160 twapSqrtPriceX96,
        uint160 sqrtPriceLimitX96,
        bool strict
    ) internal returns (uint256 spent, uint256 quoteOut) {
        try this.executeGuardedSwap(token, quote, amount, minQuoteOut, twapSqrtPriceX96, sqrtPriceLimitX96) returns (
            uint256 s, uint256 q
        ) {
            return (s, q);
        } catch {
            if (strict) revert Slippage();
            return (0, 0);
        }
    }

    function _token0(uint256 tokenId) internal view returns (address token0) {
        (
            ,
            ,
            token0,
            ,
            ,
            ,
            ,
            ,
            ,
            ,
            ,

        ) = positionManager.positions(tokenId);
    }

    /// @notice Accepts OKB, such as WOKB unwrapped from collected fees.
    /// @dev Anyone can call. Never reverts.
    receive() external payable {}
}
