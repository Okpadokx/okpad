// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {BurnMapBase} from "./BurnMapBase.sol";

/// Random captures by several players for coins of both versions, with trading, donations and time in between.
contract BurnMapHandler is BurnMapBase {
    uint16 internal constant SPAN = 12; // few tiles, so that they are fought over

    address[] public coins;
    address[] public players;
    mapping(address => uint256) public sentToDead;
    mapping(address => uint256) public sentToMap;
    mapping(address => uint256) public spent;
    mapping(address => uint256) public takes;
    mapping(uint16 => uint256) public lastPaid;
    uint256 public total;

    function init() external {
        setUp();
        coins.push(_okbCoin(factory, 0, true));
        coins.push(_okbCoin(factory, 500, false));
        coins.push(_launch(address(wokb), true, true, 250));
        coins.push(_okbCoin(factory15, 0, false));
        coins.push(_okbCoin(factory15, 500, true));
        for (uint256 i = 1; i <= 4; ++i) {
            address p = address(uint160(0xA000 + i));
            players.push(p);
            vm.deal(p, 1_000_000 ether);
            wokb.transfer(p, 100_000 ether);
            for (uint256 k; k < 5; ++k) {
                _swap(p, address(wokb), coins[k], 1 ether);
            }
        }
    }

    function take(uint16 tile, uint256 c, uint256 p, uint256 extra) external {
        tile = uint16(tile % SPAN) * 9; // up to tile 99
        address coin = coins[c % 5];
        address who = players[p % 4];
        uint256 price = map.priceOf(tile);
        uint256 value = price + (extra % 3 == 0 ? bound(extra, 0, 5 ether) : 0);
        if (value > 200 ether || value > who.balance) return;
        uint256 dead = _dead(coin);
        uint256 balance = who.balance;
        uint256 burned = _take(who, tile, coin, value);
        require(_dead(coin) - dead == burned, "burned is the change at the burn address");
        require(balance - who.balance == value, "exactly the value");
        require(map.priceOf(tile) == value * 125 / 100, "next price");
        lastPaid[tile] = value;
        spent[coin] += value;
        ++takes[coin];
        ++total;
    }

    function takeTooLittle(uint16 tile, uint256 c, uint256 p) external {
        tile = uint16(tile % SPAN) * 9;
        uint256 price = map.priceOf(tile);
        vm.prank(players[p % 4]);
        try map.take{value: price - 1}(tile, coins[c % 5], NO_LIMIT, 1, block.timestamp) {
            revert("took a tile below its price");
        } catch {}
    }

    function trade(uint256 c, uint256 p, uint256 amount, bool buy) external {
        address coin = coins[c % 5];
        address who = players[p % 4];
        if (buy) {
            _swap(who, address(wokb), coin, bound(amount, 0.001 ether, 20 ether));
        } else {
            uint256 held = IERC20(coin).balanceOf(who) / 2;
            if (held > 1 ether) _swap(who, coin, address(wokb), held);
        }
    }

    function donate(uint256 c, uint256 p, uint256 amount, bool toDead) external {
        address coin = coins[c % 5];
        address who = players[p % 4];
        amount = bound(amount, 0, IERC20(coin).balanceOf(who) / 10);
        vm.prank(who);
        IERC20(coin).transfer(toDead ? DEAD : address(map), amount);
        if (toDead) sentToDead[coin] += amount;
        else sentToMap[coin] += amount;
    }

    function wait_(uint256 s) external {
        vm.warp(vm.getBlockTimestamp() + bound(s, 0, 30 hours));
    }

    // ── Checks ──

    function check() external view {
        require(address(map).balance == 0, "map holds OKB");
        require(wokb.balanceOf(address(map)) == 0, "map holds WOKB");
        require(address(router).balance == 0 && wokb.balanceOf(address(router)) == 0, "router holds OKB");
        require(wokb.balanceOf(address(taxRouter)) + wokb.balanceOf(address(taxRouter15)) == 0, "tax router holds WOKB");

        IBurnMap.Tile[] memory all = map.tiles(0, 100);
        uint256[5] memory held;
        uint256 taken;
        for (uint16 i; i < 100; ++i) {
            uint256 price = map.priceOf(i);
            require(price >= MIN, "below MIN_PRICE");
            if (all[i].coin == address(0)) {
                require(lastPaid[i] == 0 && all[i].paid == 0 && all[i].takenAt == 0 && price == MIN, "free tile");
                continue;
            }
            require(all[i].paid == lastPaid[i] && price <= lastPaid[i] * 125 / 100, "above 125%");
            ++taken;
            for (uint256 k; k < 5; ++k) {
                if (all[i].coin == coins[k]) ++held[k];
            }
        }
        uint256 sum;
        uint256 captures;
        for (uint256 k; k < 5; ++k) {
            address coin = coins[k];
            IBurnMap.CoinStats memory s = map.statsOf(coin);
            require(s.tiles == held[k], "tiles of the coin");
            require(s.captures == takes[coin] && s.okbSpent == spent[coin], "captures and OKB");
            require(s.burned + sentToDead[coin] == _dead(coin), "burned");
            require(IERC20(coin).balanceOf(address(map)) == sentToMap[coin], "map keeps coins it bought");
            sum += s.tiles;
            captures += s.captures;
        }
        require(sum == taken && captures == total, "sums");
    }
}

contract BurnMapInvariantTest is Test {
    BurnMapHandler internal h;

    function setUp() public {
        h = new BurnMapHandler();
        vm.deal(address(h), 1);
        h.init();
        bytes4[] memory s = new bytes4[](7);
        (s[0], s[1], s[2]) = (h.take.selector, h.take.selector, h.take.selector);
        (s[3], s[4], s[5], s[6]) = (h.takeTooLittle.selector, h.trade.selector, h.donate.selector, h.wait_.selector);
        targetContract(address(h));
        targetSelector(FuzzSelector({addr: address(h), selectors: s}));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_map_adds_up() public view {
        h.check();
    }
}
