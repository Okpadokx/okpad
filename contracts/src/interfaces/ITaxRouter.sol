// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ITaxRouter
/// @notice External surface of the deployed OKPad V1 TaxRouter on X Layer Mainnet (196).
/// @dev Extra tax is read from DirectLaunchFactory and is immutable per token after launch.
///      The cap enforced at launch is 500 bps.
interface ITaxRouter {
    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    function POOL_FEE() external view returns (uint24);

    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    function BPS_DENOMINATOR() external view returns (uint256);

    /// @notice DirectLaunchFactory used to read each token's quote asset, extra tax, and fee recipient.
    /// @dev Anyone can call. Never reverts.
    function factory() external view returns (address);

    /// @notice FeeRouter that receives the collected tax and splits it 70/10/20.
    /// @dev Anyone can call. Never reverts.
    function feeRouter() external view returns (address);

    /// @notice Uniswap V3 SwapRouter02 that executes the swaps.
    /// @dev Anyone can call. Never reverts.
    function swapRouter() external view returns (address);

    /// @notice Wrapped OKB.
    /// @dev Anyone can call. Never reverts.
    function wokb() external view returns (address);

    /// @notice Buys a WOKB-quoted launch token with the attached OKB, takes the token's extra tax from the OKB,
    ///         and sends the tokens to the caller.
    /// @dev Anyone can call with OKB. The tax is sent to FeeRouter.
    /// @param token Launch token to buy. Its quote asset must be WOKB.
    /// @param minTokensOut Minimum tokens the caller accepts.
    /// @return tokensOut Tokens received by the caller.
    /// @dev Reverts if no OKB is sent, if the amount left after tax is zero, if the token is not quoted in WOKB,
    ///      or if fewer than `minTokensOut` tokens are received.
    function buyWithOkb(address token, uint256 minTokensOut) external payable returns (uint256 tokensOut);

    /// @notice Buys a launch token quoted in an ERC-20 with `quoteIn` of that quote token, takes the token's
    ///         extra tax from the input, and sends the tokens to the caller.
    /// @dev Anyone can call. The caller must approve this contract for `quoteIn` of the quote token.
    /// @param token Launch token to buy. Its quote asset must be an ERC-20 other than WOKB.
    /// @param quoteIn Amount of the quote token to spend, tax included.
    /// @param minTokensOut Minimum tokens the caller accepts.
    /// @return tokensOut Tokens received by the caller.
    /// @dev Reverts if `quoteIn` is zero, if the amount left after tax is zero, if the token is quoted in WOKB or
    ///      is unknown, or if fewer than `minTokensOut` tokens are received.
    function buyWithQuote(address token, uint256 quoteIn, uint256 minTokensOut) external returns (uint256 tokensOut);

    /// @notice Sells `tokenIn` launch tokens for the token's quote asset, takes the token's extra tax from the
    ///         proceeds, and pays the rest to the caller. WOKB-quoted tokens pay native OKB.
    /// @dev Anyone can call. The caller must approve this contract for `tokenIn` tokens.
    /// @param token Launch token to sell.
    /// @param tokenIn Amount of tokens to sell.
    /// @param minQuoteOut Minimum quote amount the caller accepts after tax.
    /// @return quoteOut Quote amount paid to the caller after tax.
    /// @dev Reverts if `tokenIn` is zero, if the token was not launched by the factory, or if the amount after
    ///      tax is below `minQuoteOut`.
    function sellForQuote(address token, uint256 tokenIn, uint256 minQuoteOut) external returns (uint256 quoteOut);
}
