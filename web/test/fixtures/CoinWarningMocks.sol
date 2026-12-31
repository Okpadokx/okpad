// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test-only coins for warning reads. Not deployed on X Layer.
contract WarningCoin {
    string public name;
    string public symbol;
    uint256 public totalSupply = 1_000_000 ether;
    mapping(address => uint256) public balanceOf;
    address public creator;
    uint256 public buyTax;
    uint256 public sellTax;
    uint256 public maxWallet;
    uint256 public maxTxAmount;
    address public locker;

    constructor(
        string memory name_,
        string memory symbol_,
        address creator_,
        uint256 creatorBalance,
        uint256 buyTax_,
        uint256 sellTax_,
        uint256 maxWallet_,
        uint256 maxTxAmount_,
        address locker_
    ) {
        name = name_;
        symbol = symbol_;
        creator = creator_;
        balanceOf[creator_] = creatorBalance;
        balanceOf[address(this)] = totalSupply - creatorBalance;
        buyTax = buyTax_;
        sellTax = sellTax_;
        maxWallet = maxWallet_;
        maxTxAmount = maxTxAmount_;
        locker = locker_;
    }
}

contract WarningLocker {
    uint256 public unlockTime;

    constructor(uint256 unlockTime_) {
        unlockTime = unlockTime_;
    }
}
