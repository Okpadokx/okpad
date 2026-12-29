// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface ILaunchpadToken is IERC20 {
    error OnlyFactory();
    error DividendPoolAlreadySet();
    error ZeroAddress();

    event DividendPoolSet(address indexed dividendPool);

    /// @notice Fixed total supply, 1,000,000,000 tokens with 18 decimals, minted once at creation.
    /// @dev Anyone can call. Never reverts.
    function MAX_SUPPLY() external view returns (uint256);
    /// @notice DirectLaunchFactory that launched this token. The only address allowed to set its dividend pool.
    /// @dev Anyone can call. Never reverts.
    function factory() external view returns (address);
    /// @notice Dividend pool notified on every transfer, or zero if this token has no dividends.
    /// @dev Anyone can call. Never reverts.
    function dividendPool() external view returns (address);

    /// @notice Sets the dividend pool that receives a callback after every transfer. Can be set only once.
    /// @dev Only `factory` can call, during launch.
    /// @param dividendPool_ Dividend pool address.
    /// @dev Reverts with `OnlyFactory` if the caller is not `factory`, `DividendPoolAlreadySet` if a pool is
    ///      already set, and `ZeroAddress` if `dividendPool_` is zero.
    function setDividendPool(address dividendPool_) external;
    /// @notice Burns `value` tokens from the caller's own balance.
    /// @dev Anyone can call, burning only their own tokens.
    /// @param value Amount of tokens to burn.
    /// @dev Reverts if the caller holds less than `value`, and when a set dividend pool's transfer callback reverts.
    function burn(uint256 value) external;
}
