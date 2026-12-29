// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ILaunchpadToken} from "./interfaces/ILaunchpadToken.sol";
import {IHolderDividendPool} from "./interfaces/IHolderDividendPool.sol";

/// @title LaunchpadToken
/// @notice Fixed 1,000,000,000 supply ERC-20. No mint authority, no transfer tax,
///         and freely transferable from block 1, with an optional immutable one-time
///         automatic holder-dividend transfer hook wired by DirectLaunchFactory at launch.
contract LaunchpadToken is ERC20, ERC20Burnable, ILaunchpadToken {
    /// @notice Fixed total supply, 1,000,000,000 tokens with 18 decimals, minted once to the factory.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant override MAX_SUPPLY = 1_000_000_000 ether;

    /// @notice DirectLaunchFactory that launched this token. The only address allowed to set its dividend pool.
    /// @dev Anyone can call. Never reverts.
    address public immutable override factory;
    /// @notice Dividend pool notified on every transfer, or zero if this token has no dividends.
    /// @dev Anyone can call. Never reverts.
    address public override dividendPool;

    /// @notice Creates a token with the given name and symbol, records its factory and mints the entire MAX_SUPPLY to
    ///         that factory.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with ZeroAddress if factory_ is zero.
    constructor(string memory name_, string memory symbol_, address factory_) ERC20(name_, symbol_) {
        if (factory_ == address(0)) revert ZeroAddress();
        factory = factory_;
        _mint(factory_, MAX_SUPPLY);
    }

    /// @notice Sets the dividend pool that receives a callback after every transfer. Can be set only once.
    /// @dev Only `factory` can call, during launch.
    /// @param dividendPool_ Dividend pool address.
    /// @dev Reverts with `OnlyFactory` if the caller is not `factory`, `DividendPoolAlreadySet` if a pool is
    ///      already set, and `ZeroAddress` if `dividendPool_` is zero.
    function setDividendPool(address dividendPool_) external override {
        if (msg.sender != factory) revert OnlyFactory();
        if (dividendPool != address(0)) revert DividendPoolAlreadySet();
        if (dividendPool_ == address(0)) revert ZeroAddress();
        dividendPool = dividendPool_;
        emit DividendPoolSet(dividendPool_);
    }

    /// @notice Burns `value` tokens from the caller's own balance.
    /// @dev Anyone can call, burning only their own tokens.
    /// @param value Amount of tokens to burn.
    /// @dev Reverts with `ERC20InsufficientBalance` if the caller holds less than `value`. If a dividend pool is
    ///      set, it also reverts when the pool's transfer callback reverts.
    function burn(uint256 value) public override(ERC20Burnable, ILaunchpadToken) {
        super.burn(value);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        address pool = dividendPool;
        if (pool != address(0)) {
            IHolderDividendPool(pool).onTokenTransfer(from, to, value);
        }
    }
}
