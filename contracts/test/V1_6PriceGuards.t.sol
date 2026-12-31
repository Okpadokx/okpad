// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RealV3Base, PoolTrader} from "./helpers/RealV3Base.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {ISwapRouter02} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";

contract BusyWallet {
    bool public closed;

    function setClosed(bool c) external {
        closed = c;
    }

    receive() external payable {
        require(!closed);
        uint256 s = gasleft();
        while (s - gasleft() < 60_000) {}
    }
}

/// Price limits of fee sales and buybacks across block boundaries, against real Uniswap V3 bytecode.
contract V1_6PriceGuardsTest is RealV3Base {
    address internal alice = address(0xA11CE);

    function _sq(int24 t) internal pure returns (uint160) {
        return LaunchMath.getSqrtRatioAtTick(t);
    }

    function _bal(address tk, address a) internal view returns (uint256) {
        return IERC20(tk).balanceOf(a);
    }

    /// A holder moves the price down after a fast rise, waits `hold` seconds, collects, and rebuys the same bag.
    function _sale(bool t0, uint256 rise, uint256 hold) internal {
        address tk = _launch(address(wokb), false, t0, 0);
        address pool = _pool(tk);
        PoolTrader t = new PoolTrader();
        vm.warp(block.timestamp + 400);
        wokb.transfer(alice, 5_000 ether);
        wokb.transfer(address(t), 5_000 ether);
        t.swap(pool, !t0, 60 ether, t0 ? MAX_S : MIN_S);
        for (uint256 i; i < 64; ++i) {
            _swap(alice, tk, address(wokb), _swap(alice, address(wokb), tk, 40 ether));
        }
        vm.warp(block.timestamp + rise);
        uint256 bag = _bal(tk, address(t));
        uint256 w0 = wokb.balanceOf(address(t));
        int24 edge = (t0 ? _tick(tk) - 6_900 : _tick(tk) + 6_900) / 200 * 200;
        (int24 lo, int24 hi) = t0 ? (edge - 200, edge) : (edge, edge + 200);
        t.swap(pool, t0, int256(bag), _sq(edge));
        t.add(pool, lo, hi, 1e25);
        vm.warp(block.timestamp + hold);
        locker.collectFeesForToken(tk);
        t.remove(pool, lo, hi, 1e25);
        uint256 have = _bal(tk, address(t));
        if (have > bag) t.swap(pool, t0, int256(have - bag), t0 ? MIN_S : MAX_S);
        else t.swap(pool, !t0, -int256(bag - have), t0 ? MAX_S : MIN_S);
        assertEq(_bal(tk, address(t)), bag, "same bag");
        assertLt(wokb.balanceOf(address(t)), w0, "no gain");
        assertGt(locker.pendingTokenFees(tk), 0, "fees wait");
        vm.warp(block.timestamp + 70);
        uint256 parked = locker.pendingTokenFees(tk);
        locker.collectFeesForToken(tk);
        assertLt(locker.pendingTokenFees(tk), parked, "and sell a minute later");
    }

    function test_FeeSale_limitHoldsAcrossBlocks() public {
        for (uint256 i; i < 2; ++i) {
            for (uint256 hold = 1; hold <= 7; hold += 3) {
                _sale(i == 0, 5, hold);
                _sale(i == 0, 30, hold);
            }
        }
    }

    function _main(uint256 pending) internal returns (address tk) {
        tk = _launch(address(wokb), false, true, 0);
        wokb.transfer(alice, 1_000 ether);
        _swap(alice, address(wokb), tk, 400 ether);
        feeRouter.setAndLockMainToken(tk);
        vm.deal(address(locker), pending * 5);
        vm.prank(address(locker));
        feeRouter.routeFee{value: pending * 5}(tk, creator);
        vm.warp(block.timestamp + 3_600);
    }

    /// After a sharp fall, lifting the price back up must not make the buyback pay the old price.
    function test_Buyback_afterFall_refusesLiftedPrice() public {
        address tk = _main(12_000 ether);
        address pool = _pool(tk);
        PoolTrader t = new PoolTrader();
        uint256 bag = _bal(tk, alice);
        vm.prank(alice);
        IERC20(tk).transfer(address(t), bag);
        int24 start = _tick(tk);
        t.swap(pool, true, int256(bag), _sq(start - 6_900));
        vm.warp(block.timestamp + 12);
        t.swap(pool, false, int256(wokb.balanceOf(address(t))), _sq(start - 6_900 + 400));
        for (uint256 i; i < 2; ++i) {
            vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
            feeRouter.pokeBuyback();
            vm.warp(block.timestamp + 1);
        }
        t.swap(pool, true, int256(_bal(tk, address(t))), _sq(start - 6_900));
        (uint256 spent,,) = feeRouter.pokeBuyback();
        assertGt(spent, 0, "runs at the real price");
    }

    /// OKB someone leaves in SwapRouter02 joins the buyback budget and cannot make buybacks fail.
    function test_Buyback_routerLeftoverJoinsBudget() public {
        address tk = _main(20 ether);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        router.exactInputSingle{value: 0.5 ether}(
            ISwapRouter02.ExactInputSingleParams(address(wokb), tk, 10_000, alice, 0.4 ether, 0, 0)
        );
        assertEq(address(router).balance, 0.1 ether);
        uint256 before = feeRouter.pendingBuybackOKB();
        (uint256 spent,, uint256 reward) = feeRouter.pokeBuyback();
        assertGt(spent, 0);
        assertEq(address(router).balance, 0);
        assertEq(feeRouter.pendingBuybackOKB(), before + 0.1 ether - spent - reward, "every wei counted");
        assertEq(
            address(feeRouter).balance,
            feeRouter.pendingBuybackOKB() + feeRouter.treasuryFees() + feeRouter.creatorFees(creator),
            "books match"
        );
        (bool ok,) = address(feeRouter).call{value: 1}("");
        assertFalse(ok, "other senders are still refused");
    }

    /// No gas limit makes an expired payout to a working wallet count as failed.
    function test_ExpiredPayout_lowGasNeverMovesIt() public {
        address tk = _launch(address(wokb), true, true, 0);
        HolderDividendPool d = HolderDividendPool(payable(divFactory.poolOf(tk)));
        BusyWallet w = new BusyWallet();
        BusyWallet shut = new BusyWallet();
        wokb.transfer(alice, 100 ether);
        uint256 got = _swap(alice, address(wokb), tk, 100 ether);
        vm.startPrank(alice);
        IERC20(tk).transfer(address(w), got / 2);
        IERC20(tk).transfer(address(shut), got / 4);
        vm.stopPrank();
        vm.warp(block.timestamp + 400);
        d.syncRewards();
        address[] memory u = new address[](2);
        (u[0], u[1]) = (address(shut), address(w));
        w.setClosed(true);
        shut.setClosed(true);
        d.batchClaimFor(u);
        w.setClosed(false);
        vm.warp(block.timestamp + 90 days);
        (uint256 owed,) = d.failedPayoutOf(address(w));
        assertGt(owed, 0);
        uint256 paid;
        for (uint256 g = 80_000; g < 400_000; g += 211) {
            uint256 s = vm.snapshotState();
            (bool ok,) = address(d).call{gas: g}(abi.encodeCall(d.batchReclaimExpired, (u)));
            if (ok) {
                assertEq(address(w).balance, owed, "paid in full");
                ++paid;
            }
            vm.revertToStateAndDelete(s);
        }
        assertGt(paid, 0);
    }
}
