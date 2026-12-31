// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RealV3Base, PoolTrader, IRealPool} from "./helpers/RealV3Base.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";

/// OKPad against real Uniswap V3 bytecode.
contract V1_6RealV3Test is RealV3Base {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function _amt(address q) internal view returns (uint256) {
        return q == address(wokb) ? 10 ether : q == address(usd) ? 1_000e6 : 1_000_000;
    }

    /// Full life in both token orders and with 18, 6 and 8 decimal quotes: parks while history is short, sells
    /// inside the 5% floor once it exists, pays holders, and everything can be sold back.
    function test_Lifecycle_allQuotes_bothOrders() public {
        address[3] memory qs = [address(wokb), address(usd), address(btc)];
        for (uint256 i; i < 6; ++i) {
            address q = qs[i / 2];
            address tk = _launch(q, true, i % 2 == 0, 0);
            HolderDividendPool d = HolderDividendPool(payable(divFactory.poolOf(tk)));
            IERC20(q).transfer(alice, _amt(q));
            uint256 got = _swap(alice, q, tk, _amt(q));
            _swap(alice, tk, q, got / 10);
            vm.warp(block.timestamp + 30);
            d.syncRewards();
            uint256 parked = locker.pendingTokenFees(tk);
            assertGt(parked, 0, "no history yet: parked");
            vm.warp(block.timestamp + 60);
            d.syncRewards();
            assertEq(locker.pendingTokenFees(tk), 0, "history exists: sold");
            vm.warp(block.timestamp + 1 days);
            d.syncRewards();
            uint256 owed = d.pendingRewards(alice);
            assertGt(owed, 0, "holder is paid");
            d.claimFor(alice);
            _swap(alice, tk, q, IERC20(tk).balanceOf(alice));
            assertEq(IERC20(tk).balanceOf(alice), 0, "all sold");
        }
    }

    /// A trade every second fills all 300 oracle slots. The averages still work.
    function test_BusyPool_tradeEverySecond_oracleStillCovers60s() public {
        address tk = _launch(address(wokb), false, true, 0);
        wokb.transfer(alice, 2_000 ether);
        _swap(alice, address(wokb), tk, 20 ether);
        for (uint256 i; i < 700; ++i) {
            vm.warp(block.timestamp + 1);
            if (i % 2 == 0) _swap(alice, tk, address(wokb), 100_000 ether);
            else _swap(alice, address(wokb), tk, 0.01 ether);
        }
        (,,, uint16 card,,,) = IRealPool(_pool(tk)).slot0();
        assertEq(card, 300);
        locker.collectFeesForToken(tk);
        assertEq(locker.pendingTokenFees(tk), 0);
    }

    function _sqrtAt(int24 tick) internal pure returns (uint160) {
        return LaunchMath.getSqrtRatioAtTick(tick);
    }

    /// After a fast rise both averages lag. A holder dumps to half price into own liquidity, collects and buys back
    /// in one block. The price from before this second must keep that unprofitable.
    function _dumpCollectRebuy(bool t0) internal {
        address tk = _launch(address(wokb), false, t0, 0);
        address pool = _pool(tk);
        PoolTrader t = new PoolTrader();
        vm.warp(block.timestamp + 400);
        wokb.transfer(alice, 5_000 ether);
        wokb.transfer(address(t), 5_000 ether);
        t.swap(pool, !t0, 60 ether, t0 ? MAX_S : MIN_S);
        for (uint256 i; i < 16; ++i) {
            _swap(alice, tk, address(wokb), _swap(alice, address(wokb), tk, 40 ether));
        }
        vm.warp(block.timestamp + 5);
        int24 start = _tick(tk);
        uint256 spot = _spot(tk);
        uint256 v0 = wokb.balanceOf(address(t)) + IERC20(tk).balanceOf(address(t)) * spot / 1e30;

        int24 edge = (t0 ? start - 6_900 : start + 6_900) / 200 * 200;
        (int24 lo, int24 hi) = t0 ? (edge - 200, edge) : (edge, edge + 200);
        t.swap(pool, t0, int256(IERC20(tk).balanceOf(address(t))), _sqrtAt(edge));
        t.add(pool, lo, hi, 1e25);
        locker.collectFeesForToken(tk);
        assertGt(locker.pendingTokenFees(tk), 0, "token fees wait instead of selling at half price");
        t.remove(pool, lo, hi, 1e25);
        t.swap(pool, !t0, int256(wokb.balanceOf(address(t))), _sqrtAt(start));

        uint256 v1 = wokb.balanceOf(address(t)) + IERC20(tk).balanceOf(address(t)) * spot / 1e30;
        assertLt(v1, v0, "attack must lose money");
        vm.warp(block.timestamp + 1);
        uint256 parked = locker.pendingTokenFees(tk);
        locker.collectFeesForToken(tk);
        assertLt(locker.pendingTokenFees(tk), parked, "sells again one second later");
    }

    function test_FastRise_dumpCollectRebuy_token0() public {
        _dumpCollectRebuy(true);
    }

    function test_FastRise_dumpCollectRebuy_token1() public {
        _dumpCollectRebuy(false);
    }
}
