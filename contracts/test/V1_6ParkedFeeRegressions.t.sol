// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DividendFeeRouting.t.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {ISwapRouter02} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Partial-fill mock router simulating Uniswap V3 hitting sqrtPriceLimitX96 mid-swap.
contract PartialFillSwapRouter is ISwapRouter02 {
    address public immutable wokb;
    uint256 public fillBps = 4000; // 40% fill when sqrtPriceLimitX96 != 0
    uint160 public lastSqrtPriceLimitX96;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function setFillBps(uint256 bps) external {
        fillBps = bps;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        override
        returns (uint256 amountOut)
    {
        lastSqrtPriceLimitX96 = params.sqrtPriceLimitX96;
        uint256 toSpend = params.sqrtPriceLimitX96 != 0
            ? (params.amountIn * fillBps) / 10_000
            : params.amountIn;
        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), toSpend);
        // Same 1e-4 quote/token rate as MockSwapRouter
        amountOut = toSpend / 10_000;
        require(amountOut >= params.amountOutMinimum, "Too little received");
        IERC20(params.tokenOut).transfer(params.recipient, amountOut);
    }

    function exactInput(ExactInputParams calldata) external payable override returns (uint256) {
        revert("unused");
    }
}

/// @notice Regression tests for V1.6 items (6), (7), (8) and review scenarios test_B & test_C.
contract V1_6ParkedFeeRegressionsTest is DividendFeeRoutingTest {
    address internal loyal = address(0x1001);
    address internal whale = address(0x1002);

    function _accrue(address tk, uint256 p, uint256 tokenFees, uint256 okb) internal {
        (,, address t0,,,,,,,,,) = npm.positions(p);
        if (okb > 0) {
            wokb.deposit{value: okb}();
            wokb.transfer(address(npm), okb);
        }
        if (tokenFees > 0) {
            deal(tk, address(npm), IERC20(tk).balanceOf(address(npm)) + tokenFees);
        }
        if (t0 == tk) {
            npm.accrueFees(p, uint128(tokenFees), uint128(okb));
        } else {
            npm.accrueFees(p, uint128(okb), uint128(tokenFees));
        }
    }

    function _pool(address tk) internal view returns (MockV3Pool) {
        return MockV3Pool(v3Factory.getPool(tk, address(wokb), 10_000));
    }

    /// @notice Regression for review test_B: 7 days of parked token fees auto-swapped during syncRewards()
    ///         enter the 24-hour streamedReserve instead of paying out in one 5-minute round.
    function test_B_ParkedFeeSnipe_Regression() public {
        vm.warp(1e6);
        vm.deal(address(this), 1000 ether);
        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("reg-b"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        address v = d.v3Pool();
        npm.seedRouter(tk, v, 700_000_000 ether);
        wokb.deposit{value: 100 ether}();
        wokb.transfer(address(swapRouter), 100 ether);

        vm.prank(v);
        IERC20(tk).transfer(loyal, 1_000_000 ether);

        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103); // mock spot 1e-4
        uint256 t = 1e6;
        for (uint256 i; i < 7; i++) {
            t += 1 days;
            vm.warp(t);
            _accrue(tk, p, 14_000 ether, 0.1 ether);
            _pool(tk).setTwapWithAge(tick, 31); // <60s -> token fees park
            d.syncRewards();
        }
        assertEq(locker.pendingTokenFees(tk), 98_000 ether, "parked while busy");
        uint256 beforeLoyal = d.pendingRewards(loyal);

        // Whale buys 90% of supply right before TWAP recovers, waits 5 minutes, triggers syncRewards()
        vm.prank(v);
        IERC20(tk).transfer(whale, 9_000_000 ether);
        t += 300;
        vm.warp(t);
        _pool(tk).setTwapWithAge(tick, 61);
        d.syncRewards();

        // Backlog was swapped cleanly into OKB and queued into the 24h stream (not dumped into the 5m round)
        assertEq(locker.pendingTokenFees(tk), 0, "parked backlog swapped");
        assertEq(d.streamedReserve(), 6.86 ether, "70% of 9.8 OKB parked pot enters 24h stream");
        assertEq(d.pendingRewards(whale), 0, "whale gets 0 in the immediate 5m round");

        // Even if whale holds another 5 minutes and triggers another round, capture is <= 0.35% of the pot
        t += 300;
        vm.warp(t);
        d.syncRewards();
        uint256 whaleGot = d.pendingRewards(whale);
        assertLt(whaleGot, 0.025 ether, "whale 5m capture is tiny (<0.36% of 6.86 OKB pot)");

        // Whale exits; loyal holds for 24h and receives the rest of the stream with zero stuck dust
        vm.prank(whale);
        IERC20(tk).transfer(v, 9_000_000 ether);
        t += 24 hours;
        vm.warp(t);
        d.syncRewards();

        assertEq(d.streamedReserve(), 0, "stream fully flushed with zero dust");
        uint256 loyalDelta = d.pendingRewards(loyal) - beforeLoyal;
        assertGt(loyalDelta, 6.83 ether, "loyal receives >99.5% of released pot");
        assertLe(whaleGot + loyalDelta, 6.86 ether, "strict solvency preserved");
    }

    /// @notice Regression for review test_C + item (8): creator can clear parked fees on a dividend token
    ///         when TWAP is available (with proceeds streamed over 24h), while no-TWAP stays owner-only.
    function test_C_CreatorClearsParkedWithTwap_NoTwapOwnerOnly_Regression() public {
        vm.warp(1e6);
        vm.deal(address(this), 100 ether);
        wokb.deposit{value: 50 ether}();
        wokb.transfer(address(swapRouter), 50 ether);

        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("reg-c"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        _accrue(tk, p, 10_000 ether, 0);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(tk), 10_000 ether);

        // No TWAP -> creator reverts TwapUnavailable (NOT OnlyAuthorizedCollector), no-TWAP stays owner-only
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(tk, 4_000 ether, 1);

        // Owner CAN recover without TWAP (item 8)
        vm.prank(owner);
        uint256 ownerOut = locker.swapPendingTokenFees(tk, 2_000 ether, 0.2 ether);
        assertEq(ownerOut, 0.2 ether);
        assertEq(locker.pendingTokenFees(tk), 8_000 ether);

        // Once TWAP is available, creator CAN clear remaining parked fees in chunks
        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103);
        _pool(tk).setTwapWithAge(tick, 61);

        vm.prank(creator);
        uint256 cOut = locker.swapPendingTokenFees(tk, 8_000 ether, 1);
        assertEq(cOut, 0.8 ether);
        assertEq(locker.pendingTokenFees(tk), 0);

        // Both releases notified HolderDividendPool -> enter streamedReserve on syncRewards()
        assertEq(d.pendingParkedNotification(), 0.7 ether, "70% of 1.0 OKB total parked swaps tagged");
        d.syncRewards();
        assertEq(d.pendingParkedNotification(), 0);
        assertEq(d.streamedReserve(), 0.7 ether, "parked swap proceeds streamed over 24h");
    }

    /// @notice Item (6): LpLocker passes sqrtPriceLimitX96 and parks unspent remainder on partial fills.
    function test_V1_6_PartialFillViaSqrtPriceLimitParksRemainder() public {
        vm.warp(1e6);
        vm.deal(address(this), 200 ether);

        PartialFillSwapRouter partialRouter = new PartialFillSwapRouter(address(wokb));
        wokb.deposit{value: 100 ether}();
        wokb.transfer(address(partialRouter), 100 ether);

        // Wire a fresh locker/factory using PartialFillSwapRouter
        FeeRouter fr = new FeeRouter(owner, treasury, address(wokb), address(partialRouter), address(v3Factory));
        LpLocker pl = new LpLocker(owner, address(npm), address(wokb), address(partialRouter), address(fr));
        LaunchpadTokenDeployer td = new LaunchpadTokenDeployer(owner);
        DirectLaunchFactory fac = new DirectLaunchFactory(
            owner, address(fr), address(pl), address(npm), address(v3Factory), address(partialRouter), address(wokb), address(td)
        );
        vm.startPrank(owner);
        td.setFactory(address(fac));
        pl.setFactory(address(fac));
        fr.setWiring(address(fac), address(pl));
        vm.stopPrank();

        vm.prank(creator);
        (address tk, uint256 posId,) = fac.launch{value: 0.01 ether}("Part", "PRT", "ipfs://p", creator, 0, bytes32("p1"), 0);

        // Accrue 100,000 token fees and enable TWAP
        deal(tk, address(npm), 100_000 ether);
        (,, address t0,,,,,,,,,) = npm.positions(posId);
        if (t0 == tk) npm.accrueFees(posId, 100_000 ether, 0);
        else npm.accrueFees(posId, 0, 100_000 ether);

        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103);
        _pool(tk).setTwapWithAge(tick, 180);

        // collectFees fills 40% (40,000 tokens -> 4 OKB) and parks remaining 60% (60,000 tokens)
        uint256 routed = pl.collectFees(posId);
        assertTrue(partialRouter.lastSqrtPriceLimitX96() != 0, "sqrtPriceLimitX96 passed to SwapRouter");
        assertEq(routed, 4 ether, "40% partial fill routed immediately");
        assertEq(pl.pendingTokenFees(tk), 60_000 ether, "60% remainder parked cleanly");
        assertEq(pl.totalTokenFeesSwapped(), 40_000 ether);

        // swapPendingTokenFees on 50,000 tokens fills 40% (20,000 -> 2 OKB) and leaves 40,000 parked
        vm.prank(creator);
        uint256 out2 = pl.swapPendingTokenFees(tk, 50_000 ether, 1);
        assertEq(out2, 2 ether);
        assertEq(pl.pendingTokenFees(tk), 40_000 ether, "only spent amount deducted from pending");
        assertEq(pl.totalTokenFeesSwapped(), 60_000 ether);

        // Direct external call to executeGuardedSwap must revert OnlySelf
        vm.expectRevert(LpLocker.OnlySelf.selector);
        pl.executeGuardedSwap(tk, address(wokb), 1, 1, 0, 0);
    }

    /// @notice Access guard on HolderDividendPool.notifyParkedRelease: only canonical LpLocker may call.
    function test_V1_6_NotifyParkedRelease_OnlyLpLocker() public {
        (,, address dp) = _launchDividendWokb(0, bytes32("guard-1"));
        HolderDividendPool d = HolderDividendPool(payable(dp));

        vm.prank(creator);
        vm.expectRevert(HolderDividendPool.OnlyLpLocker.selector);
        d.notifyParkedRelease(1 ether);

        vm.prank(owner);
        vm.expectRevert(HolderDividendPool.OnlyLpLocker.selector);
        d.notifyParkedRelease(1 ether);
    }

    /// @notice Regression: tiny repeated parked-fee swaps cannot stretch an existing streamEnd by 24h.
    function test_V1_6_TinyChunkCannotStretchStreamEnd() public {
        vm.warp(1e6);
        vm.deal(address(this), 500 ether);
        wokb.deposit{value: 200 ether}();
        wokb.transfer(address(swapRouter), 200 ether);

        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("stretch-1"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        address v = d.v3Pool();
        npm.seedRouter(tk, v, 700_000_000 ether);
        vm.prank(v);
        IERC20(tk).transfer(loyal, 1_000_000 ether);

        // Park 1,000,000 tokens (100 OKB)
        _accrue(tk, p, 1_000_000 ether, 0);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(tk), 1_000_000 ether);

        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103);
        _pool(tk).setTwapWithAge(tick, 180);

        // Release 100 OKB parked pot -> 70 OKB enters 24h stream
        vm.prank(creator);
        locker.swapPendingTokenFees(tk, 1_000_000 ether, 1);
        d.syncRewards();
        assertEq(d.streamedReserve(), 70 ether);
        assertEq(d.streamEnd(), uint64(1e6 + 24 hours));

        // Advance 23 hours (1 hour left; ~2.9166 OKB remaining in stream) and park a tiny 10-token batch
        vm.warp(1e6 + 23 hours);
        _pool(tk).setTwapWithAge(tick, 31); // <60s so syncRewards parks the tiny batch
        _accrue(tk, p, 10 ether, 0);
        d.syncRewards();
        uint64 endBefore = d.streamEnd();
        assertEq(endBefore, uint64(1e6 + 24 hours));
        assertEq(locker.pendingTokenFees(tk), 10 ether);

        // Creator tries to grief by releasing the tiny 10-token chunk (0.001 OKB -> 0.0007 OKB dividend share)
        _pool(tk).setTwapWithAge(tick, 180);
        vm.prank(creator);
        locker.swapPendingTokenFees(tk, 10 ether, 1);
        d.syncRewards();

        uint64 endAfter = d.streamEnd();
        // Weighted average stretches by ~20 seconds, NOT 23 hours!
        assertLt(endAfter - endBefore, 60, "tiny chunk must not stretch streamEnd by more than 60s");

        // After 1 hour + 60s, the entire stream is completely flushed with zero dust
        vm.warp(uint256(endAfter));
        d.syncRewards();
        assertEq(d.streamedReserve(), 0, "stream fully flushed without stretching");
    }

    /// @notice Regression: pendingParkedNotification never overshoots FeeRouter credit or mis-tags unrelated fees.
    function test_V1_6_NotifyParkedRelease_NoDriftOrMisTagging() public {
        vm.warp(1e6);
        vm.deal(address(this), 200 ether);
        wokb.deposit{value: 50 ether}();
        wokb.transfer(address(swapRouter), 50 ether);

        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("drift-1"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        address v = d.v3Pool();
        npm.seedRouter(tk, v, 700_000_000 ether);
        vm.prank(v);
        IERC20(tk).transfer(loyal, 1_000_000 ether);

        // Part A: Odd-wei rounding edge case in _collectFees (9 wei swapped + 1 wei quote fee = 10 wei routed -> 7 wei FeeRouter credit)
        // Previously _creatorShare(9) returned 8 wei > 7 wei, leaving 1 wei stale in pendingParkedNotification.
        _accrue(tk, p, 90_000, 0);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(tk), 90_000);

        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103);
        _pool(tk).setTwapWithAge(tick, 180);
        _accrue(tk, p, 0, 1); // 1 wei quote fee alongside 9 wei parked swap
        d.syncRewards();
        assertEq(d.pendingParkedNotification(), 0, "zero rounding drift in pendingParkedNotification");

        // Part B: swapPendingTokenFees before syncRewards + unrelated direct donation + normal quote fees
        // Advance past previous 24h dust stream
        vm.warp(1e6 + 25 hours);
        d.syncRewards();
        assertEq(d.streamedReserve(), 0);

        // Park 10,000 tokens (1 OKB -> 0.7 OKB dividend share)
        _pool(tk).setTwapWithAge(tick, 31);
        _accrue(tk, p, 10_000 ether, 0);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(tk), 10_000 ether);

        // Creator clears parked fees before syncRewards
        _pool(tk).setTwapWithAge(tick, 180);
        vm.prank(creator);
        locker.swapPendingTokenFees(tk, 10_000 ether, 1);
        assertEq(d.pendingParkedNotification(), 0.7 ether);

        // Before syncRewards: unrelated 2 OKB direct transfer + 1 OKB fresh quote fee (0.7 OKB dividend share)
        (bool sent,) = payable(dp).call{value: 2 ether}("");
        assertTrue(sent);
        _accrue(tk, p, 0, 1 ether);

        uint256 loyalBefore = d.pendingRewards(loyal);
        vm.warp(1e6 + 25 hours + 10);
        d.syncRewards();

        assertEq(d.pendingParkedNotification(), 0, "notification cleared completely");
        assertEq(d.streamedReserve(), 0.7 ether, "only the exact 0.7 OKB parked share enters 24h stream");
        uint256 unstreamedNow = d.undistributed() + (d.pendingRewards(loyal) - loyalBefore);
        assertGe(unstreamedNow, 2.7 ether - 10, "unrelated 2 OKB donation + 0.7 OKB normal fees are not mis-tagged as parked");
    }

    /// @notice Quiet token with only streamedReserve vesting: currentRoundInfo().waitingRewards must include
    ///         the vested stream drip so keepers and UIs trigger syncRewards() without waiting for new LP trades.
    function test_V1_6_CurrentRoundInfoIncludesVestedStreamedReserve() public {
        vm.warp(1e6);
        vm.deal(address(this), 200 ether);
        wokb.deposit{value: 50 ether}();
        wokb.transfer(address(swapRouter), 50 ether);

        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("quiet-stream"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        address v = d.v3Pool();
        npm.seedRouter(tk, v, 700_000_000 ether);
        vm.prank(v);
        IERC20(tk).transfer(loyal, 1_000_000 ether);

        // Park 100,000 tokens (10 OKB -> 7 OKB dividend share)
        int24 tick = tk < address(wokb) ? int24(-92_103) : int24(92_103);
        _pool(tk).setTwapWithAge(tick, 31);
        _accrue(tk, p, 100_000 ether, 0);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(tk), 100_000 ether);

        // Release parked fees into 24h stream; undistributed stays 0
        _pool(tk).setTwapWithAge(tick, 180);
        vm.warp(1e6 + 600);
        d.syncRewards();
        assertEq(d.undistributed(), 0);
        assertEq(d.streamedReserve(), 7 ether);

        // Immediately after queuing, vested drip is 0
        (, , , , uint256 waiting0, , ) = d.currentRoundInfo();
        assertEq(waiting0, 0, "no vested drip at t=0");

        // Halfway through 24h stream with zero new LP trades, currentRoundInfo exposes 3.5 OKB waiting
        vm.warp(1e6 + 600 + 12 hours);
        (, , , , uint256 waitingHalf, , ) = d.currentRoundInfo();
        assertEq(waitingHalf, 3.5 ether, "half of streamedReserve is visible in currentRoundInfo()");

        // Keeper calls syncRewards() on the quiet token -> round closes and distributes 3.5 OKB
        uint256 loyalBefore = d.pendingRewards(loyal);
        d.syncRewards();
        assertApproxEqAbs(d.pendingRewards(loyal) - loyalBefore, 3.5 ether, 10, "half distributed on sync");
        assertEq(d.streamedReserve(), 3.5 ether, "remaining half still streaming");

        // After remaining 12h elapses with zero trades, full 3.5 OKB remainder is visible in currentRoundInfo()
        vm.warp(1e6 + 600 + 24 hours);
        (, , , , uint256 waitingFull, , ) = d.currentRoundInfo();
        assertEq(waitingFull, 3.5 ether, "full remainder visible at streamEnd");

        d.syncRewards();
        assertEq(d.streamedReserve(), 0, "stream fully drained");
        (, , , , uint256 waitingAfter, , ) = d.currentRoundInfo();
        assertEq(waitingAfter, 0, "waitingRewards zero after closing final streamed round");
    }
}
