// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IBurnMapCommand} from "../../src/addons/IBurnMapCommand.sol";
import {BurnMapCommandBase} from "./BurnMapCommandBase.sol";

/// Random chests, orders, withdrawals and commander changes. Orders are marked valid at the stand-in instead of signed.
contract CommandHandler is BurnMapCommandBase {
    address[] public coins;
    uint256 public paidIn;
    uint256 public paidOut;
    uint256 public spentOnTiles;
    uint256 public executed;
    mapping(uint256 => uint64) public nonces;

    function init() external {
        setUp();
        coins.push(coin);
        coins.push(_okbCoin(factory, 500, false));
        coins.push(_okbCoin(factory15, 0, true));
        for (uint256 i; i < 4; ++i) {
            _open(i % 2 == 0 ? alice : bob, coins[i % 3], 2 ether, 3 ether);
        }
        paidIn = 12 ether;
    }

    function fund(uint256 id, uint256 amount) external {
        amount = bound(amount, 1, 3 ether);
        vm.prank(alice);
        command.fund{value: amount}(id % 4 + 1);
        paidIn += amount;
    }

    function withdraw(uint256 id, uint256 amount) external {
        id = id % 4 + 1;
        IBurnMapCommand.Chest memory c = _chest(id);
        if (c.balance == 0) return;
        amount = bound(amount, 1, c.balance);
        uint256 before = c.opener.balance;
        vm.prank(c.opener);
        command.withdraw(id, amount);
        require(c.opener.balance - before == amount, "opener is paid");
        paidOut += amount;
    }

    function change(uint256 id, bool toB, uint128 limit) external {
        id = id % 4 + 1;
        vm.prank(_chest(id).opener);
        command.setCommander(id, toB ? keyB : keyA, uint128(bound(limit, 0.004 ether, 3 ether)));
        ++nonces[id];
    }

    function execute(uint256 id, uint16 tile, uint256 spend, uint8 k, uint256 wait) external {
        bool rightKey = k % 8 != 0;
        vm.warp(vm.getBlockTimestamp() + bound(wait, 0, 2 hours));
        id = id % 4 + 1;
        tile = tile % 10;
        spend = spend % 8 == 0 ? bound(spend, 0, 3 ether) : bound(spend, 0.004 ether, 0.2 ether);
        IBurnMapCommand.Chest memory c = _chest(id);
        bytes memory key = (c.keyHash == keccak256(keyA)) == rightKey ? keyA : keyB;
        bytes memory signature = _order("first").signature;
        uint256 deadline = vm.getBlockTimestamp();
        _trust(key, signature, command.orderHash(id, tile, spend, 1, c.nonce, deadline));
        bool allowed =
            keccak256(key) == c.keyHash && spend <= c.maxPerTile && spend <= c.balance && spend >= map.priceOf(tile);
        uint256 total = map.statsOf(c.coin).okbSpent;
        vm.prank(submitter);
        try command.execute(id, tile, spend, 1, deadline, key, signature) {
            require(allowed, "ran an order it must refuse");
            require(map.statsOf(c.coin).okbSpent == total + spend, "spent on the chest's coin");
            require(_tile(tile).coin == c.coin, "tile");
            spentOnTiles += spend;
            ++executed;
            ++nonces[id];
        } catch {
            require(!allowed, "refused a good order");
        }
    }

    function check() external view {
        uint256 sum;
        for (uint256 id = 1; id <= 4; ++id) {
            IBurnMapCommand.Chest memory c = _chest(id);
            sum += c.balance;
            require(c.nonce == nonces[id], "nonce");
        }
        require(address(command).balance == sum, "balance is the sum of the chests");
        require(paidIn == sum + paidOut + spentOnTiles, "OKB only goes to tiles and openers");
        require(wokb.balanceOf(address(command)) == 0 && address(map).balance == 0, "nothing left behind");
    }
}

contract BurnMapCommandInvariantTest is Test {
    CommandHandler internal h;

    function setUp() public {
        h = new CommandHandler();
        vm.deal(address(h), 1);
        h.init();
        bytes4[] memory s = new bytes4[](7);
        (s[0], s[1], s[2], s[3]) = (h.execute.selector, h.execute.selector, h.execute.selector, h.execute.selector);
        (s[4], s[5], s[6]) = (h.fund.selector, h.withdraw.selector, h.change.selector);
        targetContract(address(h));
        targetSelector(FuzzSelector({addr: address(h), selectors: s}));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_chests_add_up() public view {
        h.check();
    }

    function afterInvariant() public {
        emit log_named_uint("orders run", h.executed());
    }
}
