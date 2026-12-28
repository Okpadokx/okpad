// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ITaxRouter
/// @notice External surface of the deployed OKPad V1 TaxRouter on X Layer Mainnet (196).
/// @dev Extra tax is read from DirectLaunchFactory and is immutable per token after launch.
///      The cap enforced at launch is 500 bps.
interface ITaxRouter {
    function POOL_FEE() external view returns (uint24);

    function BPS_DENOMINATOR() external view returns (uint256);

    function factory() external view returns (address);

    function feeRouter() external view returns (address);

    function swapRouter() external view returns (address);

    function wokb() external view returns (address);

    function buyWithOkb(address token, uint256 minTokensOut) external payable returns (uint256 tokensOut);

    function buyWithQuote(address token, uint256 quoteIn, uint256 minTokensOut) external returns (uint256 tokensOut);

    function sellForQuote(address token, uint256 tokenIn, uint256 minQuoteOut) external returns (uint256 quoteOut);
}
