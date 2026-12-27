// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";
import {ISwapRouter02, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";

/// @title TaxRouter
/// @notice Collects an immutable launch-time extra tax on OKPad-routed swaps.
///         Launch tokens stay standard ERC-20s, so direct Uniswap V3 swaps remain possible.
contract TaxRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint24 public constant POOL_FEE = 10_000;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    IDirectLaunchFactory public immutable factory;
    IFeeRouter public immutable feeRouter;
    ISwapRouter02 public immutable swapRouter;
    address public immutable wokb;

    error ZeroAddress();
    error UnknownToken();
    error ZeroAmount();
    error Slippage();
    error NativeMismatch();

    event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut);
    event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut);

    constructor(address factory_, address feeRouter_, address swapRouter_, address wokb_) {
        if (factory_ == address(0) || feeRouter_ == address(0) || swapRouter_ == address(0) || wokb_ == address(0)) {
            revert ZeroAddress();
        }
        factory = IDirectLaunchFactory(factory_);
        feeRouter = IFeeRouter(feeRouter_);
        swapRouter = ISwapRouter02(swapRouter_);
        wokb = wokb_;
    }

    function buyWithOkb(address token, uint256 minTokensOut) external payable nonReentrant returns (uint256 tokensOut) {
        if (msg.value == 0) revert ZeroAmount();
        if (factory.quoteOf(token) != wokb) revert NativeMismatch();
        uint16 taxBps = factory.extraTaxBpsOf(token);
        uint256 tax = (msg.value * taxBps) / BPS_DENOMINATOR;
        uint256 swapIn = msg.value - tax;
        if (swapIn == 0) revert ZeroAmount();

        IWOKB(wokb).deposit{value: swapIn}();
        IERC20(wokb).forceApprove(address(swapRouter), swapIn);
        tokensOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: wokb,
                tokenOut: token,
                fee: POOL_FEE,
                recipient: msg.sender,
                amountIn: swapIn,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        if (tokensOut < minTokensOut) revert Slippage();
        if (tax > 0) {
            feeRouter.routeFee{value: tax}(token, factory.feeRecipientOf(token));
        }
        emit TaxedBuy(token, msg.sender, msg.value, tax, tokensOut);
    }

    function buyWithQuote(address token, uint256 quoteIn, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 tokensOut)
    {
        if (quoteIn == 0) revert ZeroAmount();
        address quote = factory.quoteOf(token);
        if (quote == address(0) || quote == wokb) revert NativeMismatch();
        uint16 taxBps = factory.extraTaxBpsOf(token);
        uint256 tax = (quoteIn * taxBps) / BPS_DENOMINATOR;
        uint256 swapIn = quoteIn - tax;
        if (swapIn == 0) revert ZeroAmount();

        IERC20(quote).safeTransferFrom(msg.sender, address(this), quoteIn);
        IERC20(quote).forceApprove(address(swapRouter), swapIn);
        tokensOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: quote,
                tokenOut: token,
                fee: POOL_FEE,
                recipient: msg.sender,
                amountIn: swapIn,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        if (tokensOut < minTokensOut) revert Slippage();
        if (tax > 0) {
            IERC20(quote).forceApprove(address(feeRouter), tax);
            feeRouter.routeFeeToken(token, factory.feeRecipientOf(token), quote, tax);
        }
        emit TaxedBuy(token, msg.sender, quoteIn, tax, tokensOut);
    }

    function sellForQuote(address token, uint256 tokenIn, uint256 minQuoteOut)
        external
        nonReentrant
        returns (uint256 quoteOut)
    {
        if (tokenIn == 0) revert ZeroAmount();
        address quote = factory.quoteOf(token);
        if (quote == address(0)) revert UnknownToken();
        uint16 taxBps = factory.extraTaxBpsOf(token);

        IERC20(token).safeTransferFrom(msg.sender, address(this), tokenIn);
        IERC20(token).forceApprove(address(swapRouter), tokenIn);
        uint256 rawOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: quote,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: tokenIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        uint256 tax = (rawOut * taxBps) / BPS_DENOMINATOR;
        quoteOut = rawOut - tax;
        if (quoteOut < minQuoteOut) revert Slippage();

        if (quote == wokb) {
            if (tax > 0) {
                IWOKB(wokb).withdraw(tax);
                feeRouter.routeFee{value: tax}(token, factory.feeRecipientOf(token));
            }
            IWOKB(wokb).withdraw(quoteOut);
            (bool ok,) = msg.sender.call{value: quoteOut}("");
            if (!ok) revert Slippage();
        } else {
            if (tax > 0) {
                IERC20(quote).forceApprove(address(feeRouter), tax);
                feeRouter.routeFeeToken(token, factory.feeRecipientOf(token), quote, tax);
            }
            IERC20(quote).safeTransfer(msg.sender, quoteOut);
        }
        emit TaxedSell(token, msg.sender, tokenIn, tax, quoteOut);
    }

    receive() external payable {}
}
