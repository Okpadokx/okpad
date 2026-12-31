// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {RealV3Base} from "./helpers/RealV3Base.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";

contract PausableQuote is ERC20("Pausable", "PSE") {
    bool public paused;

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function _update(address f, address t, uint256 v) internal override {
        require(!paused, "paused");
        super._update(f, t, v);
    }
}

contract V1_6QuoteConfigTest is RealV3Base {
    address internal alice = address(0xA11CE);

    /// A launch token listed as a quote: collecting for one token must not touch the other token's parked fees.
    function test_LaunchTokenAsQuote_parkedFeesStaySeparate() public {
        address main = _launch(address(wokb), false, true, 0);
        wokb.transfer(alice, 1_000 ether);
        uint256 got = _swap(alice, address(wokb), main, 100 ether);
        _swap(alice, main, address(wokb), got / 2);
        vm.warp(block.timestamp + 10);
        locker.collectFeesForToken(main);
        uint256 parked = locker.pendingTokenFees(main);
        assertGt(parked, 0);

        factory.setQuote(main, true, 18, 1_000_000 ether, 3_000_000 ether, 6_000_000 ether);
        address other = _launch(main, false, true, 0);
        _swap(alice, main, other, 1 ether);
        locker.collectFeesForToken(other);
        assertGe(IERC20(main).balanceOf(address(locker)), parked, "parked fees still held");
        assertLe(feeRouter.creatorFeesQuote(creator, main), 0.01 ether, "only the 1% fee of a 1-token trade");

        vm.warp(block.timestamp + 400);
        locker.collectFeesForToken(main);
        assertEq(locker.pendingTokenFees(main), 0, "parked fees still sell");
    }

    /// A payout pushed while the reward token is paused fails. Ninety days later the holder is paid, not stripped.
    function _pausedPush(bool batch) internal {
        PausableQuote pq = new PausableQuote();
        pq.mint(address(this), 1e30);
        factory.setQuote(address(pq), true, 18, 10 ether, 30 ether, 60 ether);
        address tk = _launch(address(pq), true, true, 0);
        HolderDividendPool d = HolderDividendPool(payable(divFactory.poolOf(tk)));
        pq.transfer(alice, 50 ether);
        _swap(alice, address(pq), tk, 50 ether);
        vm.warp(block.timestamp + 400);
        d.syncRewards();
        uint256 owed = d.pendingRewards(alice);
        assertGt(owed, 0);
        address[] memory u = new address[](1);
        u[0] = alice;
        pq.setPaused(true);
        d.batchClaimFor(u);
        pq.setPaused(false);
        vm.warp(block.timestamp + 90 days);
        if (batch) d.batchReclaimExpired(u);
        else d.reclaimExpired(alice);
        assertEq(pq.balanceOf(alice), owed, "holder paid");
        assertEq(d.pendingRewards(alice), 0);
        assertEq(d.totalClaimed(), owed);
        assertEq(d.undistributed(), 0);
        assertEq(pq.balanceOf(address(d)), d.totalReceived() - d.totalClaimed(), "books match");
    }

    function test_PausedPush_expiry_paysHolder() public {
        _pausedPush(false);
    }

    function test_PausedPush_batchExpiry_paysHolder() public {
        _pausedPush(true);
    }
}
