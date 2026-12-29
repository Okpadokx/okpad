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
    uint256 public constant override MAX_SUPPLY = 1_000_000_000 ether;

    address public immutable override factory;
    address public override dividendPool;

    constructor(string memory name_, string memory symbol_, address factory_) ERC20(name_, symbol_) {
        if (factory_ == address(0)) revert ZeroAddress();
        factory = factory_;
        _mint(factory_, MAX_SUPPLY);
    }

    function setDividendPool(address dividendPool_) external override {
        if (msg.sender != factory) revert OnlyFactory();
        if (dividendPool != address(0)) revert DividendPoolAlreadySet();
        if (dividendPool_ == address(0)) revert ZeroAddress();
        dividendPool = dividendPool_;
        emit DividendPoolSet(dividendPool_);
    }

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
