// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {BurnMap} from "../../src/addons/BurnMap.sol";
import {DirectLaunchFactory} from "../../src/DirectLaunchFactory.sol";
import {TaxRouter} from "../../src/TaxRouter.sol";
import {BurnMapBase} from "./BurnMapBase.sol";

/// Rules, views, prices and both contract versions, on the real Uniswap V3 bytecode.
contract BurnMapTest is BurnMapBase {
    // ── Taking a tile ──

    /// What take() buys must equal what the same trade gives a normal buyer.
    function _checkTake(DirectLaunchFactory f, TaxRouter t, uint16 tax, bool token0) internal {
        address coin = _okbCoin(f, tax, token0);
        uint256 value = 0.37 ether;

        uint256 snap = vm.snapshotState();
        vm.deal(bob, value);
        vm.prank(bob);
        uint256 expected = t.buyWithOkb{value: value}(coin, 0);
        vm.revertToState(snap);

        uint256 before = alice.balance;
        vm.expectEmit(address(map));
        emit IBurnMap.TileTaken(7, coin, alice, address(0), value, expected, value * 125 / 100);
        vm.prank(alice);
        uint256 burned = map.take{value: value}(7, coin, MIN, expected, block.timestamp);

        assertEq(burned, expected, "same price as a normal buy");
        assertEq(_dead(coin), burned, "all at the burn address");
        assertEq(before - alice.balance, value, "exactly msg.value");
        _assertEmpty(coin);
        IBurnMap.Tile memory tile = _tile(7);
        assertEq(tile.coin, coin);
        assertEq(tile.by, alice);
        assertEq(tile.takenAt, block.timestamp);
        assertEq(tile.paid, value);
        IBurnMap.CoinStats memory s = map.statsOf(coin);
        assertEq(s.tiles, 1);
        assertEq(s.captures, 1);
        assertEq(s.okbSpent, value);
        assertEq(s.burned, burned);
    }

    function test_take_v16_plain_bothOrders() public {
        _checkTake(factory, taxRouter, 0, true);
        vm.warp(block.timestamp + 1 days);
        map = new BurnMap(_suites(), address(wokb), address(router));
        _checkTake(factory, taxRouter, 0, false);
    }

    function test_take_v16_maxTax_paysTheTaxOnce() public {
        uint256 before = address(feeRouter).balance;
        _checkTake(factory, taxRouter, 500, true);
        assertEq(address(feeRouter).balance - before, uint256(0.37 ether) * 500 / 10_000, "5% to the fee split");
    }

    function test_take_v16_maxTax_otherOrder() public {
        _checkTake(factory, taxRouter, 500, false);
    }

    function test_take_v15_plain() public {
        _checkTake(factory15, taxRouter15, 0, true);
    }

    function test_take_v15_maxTax() public {
        uint256 before = address(feeRouter15).balance;
        _checkTake(factory15, taxRouter15, 500, false);
        assertEq(address(feeRouter15).balance - before, uint256(0.37 ether) * 500 / 10_000, "V1.5 fee split");
    }

    function test_take_dividendCoins() public {
        address plain = _launch(address(wokb), true, true, 0);
        address taxed = _launch(address(wokb), true, false, 500);
        _take(alice, 0, plain, 1 ether);
        _take(alice, 1, taxed, 1 ether);
        _assertEmpty(plain);
        _assertEmpty(taxed);
        assertEq(map.statsOf(plain).burned, _dead(plain));
        assertEq(map.statsOf(taxed).burned, _dead(taxed));
    }

    function test_take_overAnotherCoin_movesTheTile() public {
        address a = _okbCoin(factory, 0, true);
        address b = _okbCoin(factory15, 100, true);
        _take(alice, 3, a, MIN);
        _take(alice, 4, a, MIN);
        _take(bob, 3, b, 1 ether);
        assertEq(map.statsOf(a).tiles, 1);
        assertEq(map.statsOf(a).captures, 2);
        assertEq(map.statsOf(b).tiles, 1);
        assertEq(_tile(3).coin, b);
        assertEq(_tile(4).coin, a);
    }

    function test_take_ownTileAgain_pushesThePrice() public {
        address a = _okbCoin(factory, 0, true);
        _take(alice, 3, a, MIN);
        _take(alice, 3, a, map.priceOf(3));
        IBurnMap.CoinStats memory s = map.statsOf(a);
        assertEq(s.tiles, 1, "still one tile");
        assertEq(s.captures, 2);
        assertEq(s.okbSpent, MIN + MIN * 125 / 100);
        assertEq(map.priceOf(3), (MIN * 125 / 100) * 125 / 100);
    }

    function test_take_twiceInOneBlock_paysTheNewPrice() public {
        address a = _okbCoin(factory, 0, true);
        address b = _okbCoin(factory, 0, true);
        _take(alice, 3, a, 1 ether);
        vm.startPrank(bob);
        vm.expectRevert(IBurnMap.PriceMoved.selector);
        map.take{value: MIN}(3, b, MIN, 1, block.timestamp);
        vm.expectRevert(IBurnMap.PriceTooLow.selector);
        map.take{value: 1.25 ether - 1}(3, b, NO_LIMIT, 1, block.timestamp);
        map.take{value: 1.25 ether}(3, b, 1.25 ether, 1, block.timestamp);
        vm.stopPrank();
        assertEq(_tile(3).coin, b);
    }

    // ── Refusals ──

    function test_refusals_returnAllOkb() public {
        address a = _okbCoin(factory, 0, true);
        address taxed = _okbCoin(factory, 500, true);
        address usdCoin = _launch(address(usd), false, true, 0);
        uint256 t = vm.getBlockTimestamp();
        uint256 before = alice.balance;
        vm.startPrank(alice);
        vm.expectRevert(IBurnMap.Expired.selector);
        map.take{value: MIN}(0, a, NO_LIMIT, 1, t - 1);
        vm.expectRevert(IBurnMap.UnknownTile.selector);
        map.take{value: MIN}(100, a, NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.UnknownTile.selector);
        map.take{value: MIN}(type(uint16).max, a, NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.PriceMoved.selector);
        map.take{value: MIN}(0, a, MIN - 1, 1, t);
        vm.expectRevert(IBurnMap.PriceTooLow.selector);
        map.take{value: MIN - 1}(0, a, NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.PriceTooLow.selector);
        map.take(0, a, NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.UnknownCoin.selector);
        map.take{value: MIN}(0, address(usd), NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.UnknownCoin.selector);
        map.take{value: MIN}(0, address(0), NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.UnsupportedPair.selector);
        map.take{value: MIN}(0, usdCoin, NO_LIMIT, 1, t);
        vm.expectRevert(IBurnMap.TooFewCoins.selector);
        map.take{value: MIN}(0, a, NO_LIMIT, 1e30, t);
        vm.expectRevert(IBurnMap.TooFewCoins.selector);
        map.take{value: MIN}(0, taxed, NO_LIMIT, 1e30, t);
        vm.stopPrank();
        assertEq(alice.balance, before);
        assertEq(_tile(0).coin, address(0));
        assertEq(map.statsOf(a).captures, 0);
    }

    function test_deadline_lastSecondWorks() public {
        address a = _okbCoin(factory, 0, true);
        vm.prank(alice);
        map.take{value: MIN}(99, a, MIN, 1, block.timestamp);
        assertEq(_tile(99).coin, a);
    }

    function test_supported() public {
        assertTrue(map.supported(_okbCoin(factory, 0, true)));
        assertTrue(map.supported(_okbCoin(factory, 500, true)));
        assertTrue(map.supported(_okbCoin(factory15, 500, true)));
        assertFalse(map.supported(_launch(address(usd), false, true, 0)));
        assertFalse(map.supported(address(wokb)));
        assertFalse(map.supported(address(0)));
    }

    // ── Price ──

    function test_price_overTime() public {
        address a = _okbCoin(factory, 0, true);
        assertEq(map.priceOf(0), MIN);
        _take(alice, 0, a, 0.8 ether);
        uint256 t = vm.getBlockTimestamp();
        assertEq(map.priceOf(0), 1 ether, "0 s");
        vm.warp(t + 1);
        assertEq(map.priceOf(0), 1 ether - (1 ether - MIN) / uint256(86_400), "1 s");
        vm.warp(t + 12 hours);
        assertEq(map.priceOf(0), (1 ether + MIN) / 2, "half way");
        vm.warp(t + 1 days - 1);
        assertGt(map.priceOf(0), MIN);
        assertLt(map.priceOf(0), MIN + 0.00002 ether, "last second");
        vm.warp(t + 1 days);
        assertEq(map.priceOf(0), MIN, "24 h");
        vm.warp(t + 1 days + 1);
        assertEq(map.priceOf(0), MIN, "24 h and 1 s");
        vm.warp(t + 3650 days);
        assertEq(map.priceOf(0), MIN, "ten years");
    }

    function testFuzz_price_bounds(uint96 paid, uint32 a, uint32 b) public {
        address coin = _okbCoin(factory, 0, true);
        uint256 value = bound(paid, MIN, 50_000 ether);
        _take(alice, 0, coin, value);
        uint256 t = vm.getBlockTimestamp();
        (uint256 early, uint256 late) = a < b ? (uint256(a), uint256(b)) : (uint256(b), uint256(a));
        vm.warp(t + early % 100_000);
        uint256 p0 = map.priceOf(0);
        assertGe(p0, MIN);
        assertLe(p0, value * 125 / 100);
        vm.warp(t + early % 100_000 + late % 100_000);
        assertLe(map.priceOf(0), p0, "never rises by itself");
    }

    function testFuzz_take_anyValue(uint96 raw, uint16 tile, bool v15, uint16 tax) public {
        tile = uint16(bound(tile, 0, 99));
        tax = uint16(bound(tax, 0, 500));
        address coin = _okbCoin(v15 ? factory15 : factory, tax, tile % 2 == 0);
        uint256 value = bound(raw, MIN, 90_000 ether);
        uint256 burned = _take(alice, tile, coin, value);
        assertEq(_dead(coin), burned);
        assertEq(map.statsOf(coin).okbSpent, value);
        assertEq(_tile(tile).paid, value);
        _assertEmpty(coin);
    }

    // ── Views and setup ──

    function test_views_ranges() public {
        address a = _okbCoin(factory, 0, true);
        _take(alice, 98, a, MIN);
        assertEq(map.tiles(0, 100).length, 100);
        assertEq(map.tiles(0, 100)[98].coin, a);
        assertEq(map.tiles(90, 10)[8].by, alice);
        assertEq(map.tiles(100, 0).length, 0);
        vm.expectRevert(IBurnMap.UnknownTile.selector);
        map.tiles(91, 10);
        vm.expectRevert(IBurnMap.UnknownTile.selector);
        map.tiles(type(uint16).max, type(uint16).max);
        vm.expectRevert(IBurnMap.UnknownTile.selector);
        map.priceOf(100);
        address[] memory list = new address[](3);
        (list[0], list[1], list[2]) = (address(0), a, a);
        IBurnMap.CoinStats[] memory s = map.statsOfMany(list);
        assertEq(s[0].captures, 0);
        assertEq(s[1].burned, _dead(a));
        assertEq(s[2].tiles, 1);
        assertEq(map.statsOfMany(new address[](0)).length, 0);
    }

    function test_constructor_rejectsBadSetup() public {
        IBurnMap.Suite[] memory s = new IBurnMap.Suite[](0);
        vm.expectRevert(IBurnMap.InvalidSetup.selector);
        new BurnMap(s, address(wokb), address(router));
        s = _suites();
        vm.expectRevert(IBurnMap.InvalidSetup.selector);
        new BurnMap(s, address(usd), address(router));
        (s[0].taxRouter, s[1].taxRouter) = (s[1].taxRouter, s[0].taxRouter);
        vm.expectRevert(IBurnMap.InvalidSetup.selector);
        new BurnMap(s, address(wokb), address(router));
        s = _suites();
        s[1] = s[0];
        vm.expectRevert(IBurnMap.InvalidSetup.selector);
        new BurnMap(s, address(wokb), address(router));
        s = _suites();
        s[1].factory = address(0xBEEF);
        vm.expectRevert();
        new BurnMap(s, address(wokb), address(router));
        IBurnMap.Suite[] memory kept = map.suites();
        assertEq(kept.length, 2);
        assertEq(kept[1].taxRouter, address(taxRouter15));
        assertEq(address(map.v3Factory()), v3f);
    }

    function test_constants() public view {
        assertEq(map.TILES(), 100);
        assertEq(map.MIN_PRICE(), 0.005 ether);
        assertEq(map.DECAY(), 86_400);
        assertEq(map.POOL_FEE(), 10_000);
        assertEq(map.BURN_ADDRESS(), DEAD);
    }

    // ── Gas ──

    function _coolAll(address coin) internal {
        address[12] memory all = [
            address(map),
            coin,
            _poolOf(coin),
            address(router),
            v3f,
            address(wokb),
            address(factory),
            address(taxRouter),
            address(feeRouter),
            address(factory15),
            address(taxRouter15),
            address(feeRouter15)
        ];
        for (uint256 i; i < 12; ++i) {
            vm.cool(all[i]);
        }
    }

    function _poolOf(address coin) internal view returns (address) {
        return map.v3Factory().getPool(coin, address(wokb), 10_000);
    }

    /// Execution gas from cold storage, without the 21,000 base and about 2,000 for the call data.
    function _gas(string memory name, address who, uint16 tile, address coin) internal {
        uint256 value = map.priceOf(tile);
        _coolAll(coin);
        vm.prank(who);
        uint256 g = gasleft();
        map.take{value: value}(tile, coin, NO_LIMIT, 1, block.timestamp);
        g -= gasleft();
        emit log_named_uint(name, g);
        assertLt(g, 700_000, name);
    }

    function test_gas_take() public {
        address plain = _okbCoin(factory, 0, true);
        address taxed = _okbCoin(factory, 500, true);
        address plain15 = _okbCoin(factory15, 0, true);
        address taxed15 = _okbCoin(factory15, 500, true);
        address dividends = _launch(address(wokb), true, true, 500);
        _gas("V1.6 plain, coin's first tile", alice, 0, plain);
        _gas("V1.6 plain, another free tile", alice, 1, plain);
        _gas("V1.6 5% tax, coin's first tile", alice, 2, taxed);
        _gas("V1.6 5% tax, over another coin", alice, 0, taxed);
        _gas("V1.6 dividends and 5% tax, first tile", alice, 5, dividends);
        _gas("V1.5 plain, coin's first tile", alice, 3, plain15);
        _gas("V1.5 5% tax, coin's first tile", alice, 4, taxed15);
    }

    function test_gas_tiles_fullMapFitsAnEthCall() public {
        address plain = _okbCoin(factory, 0, true);
        for (uint16 i; i < 100; ++i) {
            _take(alice, i, plain, MIN);
        }
        assertEq(map.statsOf(plain).tiles, 100);
        vm.cool(address(map));
        uint256 g = gasleft();
        IBurnMap.Tile[] memory all = map.tiles(0, 100);
        g -= gasleft();
        assertEq(all[99].coin, plain);
        emit log_named_uint("tiles(0, 100), full map", g);
        assertLt(g, 1_000_000, "must fit an eth_call");
    }
}
