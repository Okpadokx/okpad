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

    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant BPS_DENOMINATOR = 10_000;

    /// @notice DirectLaunchFactory used to read each token's quote asset, extra tax, and fee recipient.
    /// @dev Anyone can call. Never reverts.
    IDirectLaunchFactory public immutable factory;
    /// @notice FeeRouter that receives the collected tax and splits it 70/10/20.
    /// @dev Anyone can call. Never reverts.
    IFeeRouter public immutable feeRouter;
    /// @notice Uniswap V3 SwapRouter02 that executes the swaps.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;
    /// @notice Wrapped OKB.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;

    error ZeroAddress();
    error UnknownToken();
    error ZeroAmount();
    error Slippage();
    error NativeMismatch();

    event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut);
    event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut);

    /// @notice Sets the launch factory, fee router, swap router and WOKB used for taxed swaps.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with ZeroAddress if any address argument is zero.
    constructor(address factory_, address feeRouter_, address swapRouter_, address wokb_) {
        if (factory_ == address(0) || feeRouter_ == address(0) || swapRouter_ == address(0) || wokb_ == address(0)) {
            revert ZeroAddress();
        }
        factory = IDirectLaunchFactory(factory_);
        feeRouter = IFeeRouter(feeRouter_);
        swapRouter = ISwapRouter02(swapRouter_);
        wokb = wokb_;
    }

    /// @notice Buys a WOKB-quoted launch token with the attached OKB, takes the token's extra tax from the OKB,
    ///         and sends the tokens to the caller.
    /// @dev Anyone can call with OKB. The tax is sent to FeeRouter.
    /// @param token Launch token to buy. Its quote asset must be WOKB.
    /// @param minTokensOut Minimum tokens the caller accepts.
    /// @return tokensOut Tokens received by the caller.
    /// @dev Reverts with `ZeroAmount` if no OKB is sent or the amount left after tax is zero, `NativeMismatch`
    ///      if the token is not quoted in WOKB (including unknown tokens), and `Slippage` if fewer than
    ///      `minTokensOut` tokens are received. Also reverts if the swap or the tax routing fails.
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

    /// @notice Buys a launch token quoted in an ERC-20 with `quoteIn` of that quote token, takes the token's
    ///         extra tax from the input, and sends the tokens to the caller.
    /// @dev Anyone can call. The caller must approve this contract for `quoteIn` of the quote token.
    /// @param token Launch token to buy. Its quote asset must be an ERC-20 other than WOKB.
    /// @param quoteIn Amount of the quote token to spend, tax included.
    /// @param minTokensOut Minimum tokens the caller accepts.
    /// @return tokensOut Tokens received by the caller.
    /// @dev Reverts with `ZeroAmount` if `quoteIn` is zero or the amount left after tax is zero,
    ///      `NativeMismatch` if the token is quoted in WOKB or is unknown, and `Slippage` if fewer than
    ///      `minTokensOut` tokens are received. Also reverts if pulling the quote token, the swap, or the tax
    ///      routing fails.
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

    /// @notice Sells `tokenIn` launch tokens for the token's quote asset, takes the token's extra tax from the
    ///         proceeds, and pays the rest to the caller. WOKB-quoted tokens pay native OKB.
    /// @dev Anyone can call. The caller must approve this contract for `tokenIn` tokens.
    /// @param token Launch token to sell.
    /// @param tokenIn Amount of tokens to sell.
    /// @param minQuoteOut Minimum quote amount the caller accepts after tax.
    /// @return quoteOut Quote amount paid to the caller after tax.
    /// @dev Reverts with `ZeroAmount` if `tokenIn` is zero, `UnknownToken` if the token was not launched by the
    ///      factory, and `Slippage` if the amount after tax is below `minQuoteOut` or the native OKB payment
    ///      fails. Also reverts if pulling the tokens, the swap, or the tax routing fails.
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

    /// @notice Accepts OKB, such as WOKB withdrawn during a sell.
    /// @dev Anyone can call. Never reverts.
    receive() external payable {}
}
