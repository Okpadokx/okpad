// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// V1.6 review tests. Copy into contracts/test/ and run:
//   forge test --match-path "test/V1_6ReviewTests.t.sol" -vv

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {ISwapRouter02} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {MockPositionManager, MockV3Factory, MockV3Pool, MockWOKB} from "./helpers/OKPadMocks.sol";

/// Quote token with an issuer that can pause it or freeze single addresses (USDC / USDT0 / xStock style).
contract FreezableQuote is ERC20("Freezable", "FRZ") {
    bool public paused;
    mapping(address => bool) public frozen;

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function setFrozen(address a, bool f) external {
        frozen[a] = f;
    }

    function _update(address f, address t, uint256 v) internal override {
        require(!paused, "paused");
        require(!frozen[f] && !frozen[t], "frozen");
        super._update(f, t, v);
    }
}

/// Swap router with real Uniswap V3 single-range maths: 1% input fee, constant L, sqrtPriceLimitX96 partial fills
/// and the "SPL" revert when the price is already past the limit.
contract V3MathRouter is ISwapRouter02 {
    uint256 internal constant Q96 = 1 << 96;
    uint256 public sqrtP;
    uint256 public L;

    function set(uint256 sqrtP_, uint256 L_) external {
        sqrtP = sqrtP_;
        L = L_;
    }

    function exactInputSingle(ExactInputSingleParams calldata p) external payable override returns (uint256 out) {
        bool z = p.tokenIn < p.tokenOut;
        uint256 s = sqrtP;
        uint256 lim = p.sqrtPriceLimitX96;
        uint256 net = p.amountIn * 99 / 100;
        uint256 spent = p.amountIn;
        uint256 n;
        if (z) {
            if (lim != 0) require(lim < s, "SPL");
            n = Math.mulDiv(L * Q96, s, L * Q96 + net * s, Math.Rounding.Ceil);
            if (lim != 0 && n < lim) {
                n = lim;
                net = Math.mulDiv(Math.mulDiv(L, Q96, n, Math.Rounding.Ceil), s - n, s, Math.Rounding.Ceil);
                spent = Math.mulDiv(net, 100, 99, Math.Rounding.Ceil);
            }
            out = Math.mulDiv(L, s - n, Q96);
        } else {
            if (lim != 0) require(lim > s, "SPL");
            n = s + Math.mulDiv(net, Q96, L);
            if (lim != 0 && n > lim) {
                n = lim;
                net = Math.mulDiv(L, n - s, Q96, Math.Rounding.Ceil);
                spent = Math.mulDiv(net, 100, 99, Math.Rounding.Ceil);
            }
            out = Math.mulDiv(Math.mulDiv(L, Q96, s), n - s, n);
        }
        if (spent > p.amountIn) spent = p.amountIn;
        sqrtP = n;
        IERC20(p.tokenIn).transferFrom(msg.sender, address(this), spent);
        require(out >= p.amountOutMinimum, "Too little received");
        IERC20(p.tokenOut).transfer(p.recipient, out);
    }

    function exactInput(ExactInputParams calldata) external payable override returns (uint256) {
        revert("unused");
    }
}

/// Holder that uses its OKB payout callback to re-enter everything it can.
contract ReentrantHolder {
    HolderDividendPool public immutable pool;
    LpLocker public immutable locker;
    IERC20 public immutable token;
    uint256 public hits;
    bool public claimReentered;
    bool public syncReentered;
    bool public swapReentered;
    bool public moved;

    constructor(HolderDividendPool p, LpLocker l, IERC20 t) {
        pool = p;
        locker = l;
        token = t;
    }

    function go() external {
        pool.claim();
    }

    receive() external payable {
        if (hits++ > 0) return;
        try pool.claim() {
            claimReentered = true;
        } catch {}
        try pool.syncRewards() {
            syncReentered = true;
        } catch {}
        try locker.swapPendingTokenFees(address(token), 1 ether, 1) {
            swapReentered = true;
        } catch {}
        uint256 b = token.balanceOf(address(this));
        token.transfer(address(0xCAFE), b);
        moved = true;
    }
}

contract V1_6Review_Base is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    V3MathRouter internal router;
    FreezableQuote internal usd;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal treasury = address(0xFEE);
    address internal creator = address(0xC0FFEE);
    address internal loyal = address(0x1001);
    address internal whale = address(0x1002);

    // Launch token under test
    address internal tk;
    uint256 internal pos;
    HolderDividendPool internal d;
    address internal v;
    address internal quote;
    int24 internal tick;
    uint256 internal LIQ = 4e23; // 5% price move is about 1,000,000 tokens at 1e-4 WOKB/token

    function setUp() public virtual {
        vm.warp(1e6);
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        router = new V3MathRouter();
        usd = new FreezableQuote();
        feeRouter = new FeeRouter(address(this), treasury, address(wokb), address(router), address(v3Factory));
        locker = new LpLocker(address(this), address(npm), address(wokb), address(router), address(feeRouter));
        LaunchpadTokenDeployer td = new LaunchpadTokenDeployer(address(this));
        factory = new DirectLaunchFactory(
            address(this), address(feeRouter), address(locker), address(npm), address(v3Factory), address(router),
            address(wokb), address(td)
        );
        td.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(router), address(wokb));
        divFactory = new HolderDividendFactory(
            address(this), address(feeRouter), address(factory), address(locker), address(router), address(npm),
            address(v3Factory), address(wokb)
        );
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usd), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.deal(address(this), 1_000_000 ether);
        vm.deal(creator, 100 ether);
        wokb.deposit{value: 100_000 ether}();
        wokb.transfer(address(router), 50_000 ether);
        usd.mint(address(router), 1e15);
    }

    /// wantToken0 picks the pool ordering so both swap directions are covered.
    function _launch(address q, bool wantToken0) internal {
        quote = q;
        uint256 fee = factory.launchFeeOKB(); // read before vm.prank, or the prank is spent on this call
        for (uint256 i;; ++i) {
            bytes32 salt = bytes32(i);
            address p = factory.predictToken(creator, "T", "T", salt);
            if ((p < q) != wantToken0) continue;
            vm.prank(creator);
            (tk, pos,) = factory.launchQuoted{value: fee}(
                "T", "T", "u", address(divFactory), 0, salt, 0, q, 0, 0
            );
            break;
        }
        assertEq(factory.creatorOf(tk), creator);
        d = HolderDividendPool(payable(divFactory.poolOf(tk)));
        v = d.v3Pool();
        npm.seedRouter(tk, v, 500_000_000 ether);
        npm.seedRouter(tk, address(router), 200_000_000 ether);
        tick = wantToken0 ? int24(-92_103) : int24(92_103);
    }

    function _twap(uint32 age) internal {
        MockV3Pool(v).setTwapWithAge(tick, age);
    }

    /// Put spot at bps/10000 of TWAP (price of the token in quote).
    function _spot(uint256 bps) internal {
        uint256 t = LaunchMath.getSqrtRatioAtTick(tick);
        uint256 f = Math.sqrt(bps * 1e32); // sqrt(bps/1e4) * 1e18
        router.set(tk < quote ? t * f / 1e18 : t * 1e18 / f, LIQ);
    }

    function _give(address to, uint256 a) internal {
        vm.prank(v);
        IERC20(tk).transfer(to, a);
    }

    function _accrue(uint256 tokenFees, uint256 quoteFees) internal {
        if (quoteFees > 0) {
            if (quote == address(wokb)) wokb.transfer(address(npm), quoteFees);
            else usd.mint(address(npm), quoteFees);
        }
        if (tk < quote) npm.accrueFees(pos, uint128(tokenFees), uint128(quoteFees));
        else npm.accrueFees(pos, uint128(quoteFees), uint128(tokenFees));
    }

    function _park(uint256 amt) internal {
        _twap(31);
        _accrue(amt, 0);
        d.syncRewards();
        assertGe(locker.pendingTokenFees(tk), amt, "parked");
        _twap(300);
    }
}

contract V1_6ReviewTest is V1_6Review_Base {
    // ───────────────────────── Finding: fee-blind TWAP floor vs price limit ─────────────────────────

    function _trySwap(uint256 amt) internal returns (bool ok) {
        uint256 snap = vm.snapshotState();
        vm.prank(creator);
        try locker.swapPendingTokenFees(tk, amt, 1) {
            ok = true;
        } catch {}
        vm.revertToState(snap);
    }

    /// Regression: the floor accounts for the 1% pool fee, so partial fills work all the way to the -5% price limit.
    function _band(bool t0) internal {
        _launch(address(wokb), t0);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(5_000_000 ether);

        uint16[6] memory spots = [uint16(9_800), 9_700, 9_680, 9_590, 9_550, 9_510];
        for (uint256 i; i < spots.length; ++i) {
            _spot(spots[i]);
            assertTrue(_trySwap(5_000_000 ether), "large swap fills partially");
            assertTrue(_trySwap(1_000 ether), "small chunk fills");
        }
        _spot(9_480);
        assertFalse(_trySwap(1_000 ether), "beyond -5%: refused");

        _spot(9_680);
        _accrue(50_000 ether, 1 ether);
        vm.warp(block.timestamp + 400);
        _twap(300);
        d.syncRewards();
        assertLt(locker.pendingTokenFees(tk), 5_050_000 ether, "sync sells part of the pile");
    }

    /// Regression: after a pump the 60s average (higher token price) protects the sale, not the lagging 300s one.
    /// After a dump the 300s average still applies. Checked in both token orders.
    function _twoWindows(bool t0) internal {
        _launch(address(wokb), t0);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(900_000 ether);
        int56 up = tk < quote ? int56(1_823) : int56(-1_823); // about +20% token price
        _mockObserve(tick, tick + int24(up));
        _spot(10_000);
        assertFalse(_trySwap(1_000 ether), "20% under the 60s average: refused");
        _spot(12_000);
        assertTrue(_trySwap(1_000 ether), "at the 60s average: allowed");
        _mockObserve(tick, tick - int24(up));
        _spot(8_333);
        assertFalse(_trySwap(1_000 ether), "after a dump the 300s average still protects");
        vm.clearMockedCalls();
    }

    function _mockObserve(int24 longTick, int24 shortTick) internal {
        uint32[] memory ago = new uint32[](7);
        ago[0] = 300;
        ago[1] = 60;
        ago[2] = 30;
        ago[3] = 10;
        ago[4] = 3;
        ago[5] = 1;
        int56[] memory c = new int56[](7);
        c[0] = -int56(longTick) * 300;
        for (uint256 i = 1; i < 6; ++i) c[i] = -int56(shortTick) * int56(uint56(ago[i]));
        vm.mockCall(v, abi.encodeWithSignature("observe(uint32[])", ago), abi.encode(c, new uint160[](7)));
    }

    function test_TwoWindows_token0() public {
        _twoWindows(true);
    }

    function test_TwoWindows_token1() public {
        _twoWindows(false);
    }

    function test_BandMismatch_token0() public {
        _band(true);
    }

    function test_BandMismatch_token1() public {
        _band(false);
    }

    /// A real partial fill ends at the limit, so the next call must fail until the TWAP follows down.
    function test_PartialFill_realMaths_bothOrders() public {
        for (uint256 k; k < 2; ++k) {
            _launch(address(wokb), k == 0);
            _give(loyal, 1_000_000 ether);
            _spot(10_000);
            _park(5_000_000 ether);
            uint256 before = locker.pendingTokenFees(tk);
            vm.prank(creator);
            uint256 out = locker.swapPendingTokenFees(tk, before, 1);
            uint256 spent = before - locker.pendingTokenFees(tk);
            assertGt(spent, 900_000 ether);
            assertLt(spent, 1_100_000 ether);
            assertGe(out * 10_000 * 10_000 / spent, 9_500, "average price within 5% of TWAP after fee");
            assertEq(IERC20(tk).balanceOf(address(locker)), locker.pendingTokenFees(tk), "locker holds what it owes");
            assertEq(d.pendingParkedNotification(), feeRouter.creatorFees(address(d)), "all of it tagged");
            assertFalse(_trySwap(1_000 ether), "at the limit nothing more sells");
            d.syncRewards(); // but sync itself is not blocked
        }
    }

    // ───────────────────────── Gas griefing of the swallowed calls ─────────────────────────

    /// Creator starves notifyParkedRelease of gas (its failure is swallowed) to skip the 24h stream.
    function test_GasSweep_creatorCannotSkipStream() public {
        _launch(address(wokb), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(100_000 ether);
        uint256 okRuns;
        for (uint256 g = 150_000; g < 900_000; g += 500) {
            uint256 snap = vm.snapshotState();
            vm.prank(creator);
            (bool ok,) = address(locker).call{gas: g}(
                abi.encodeCall(locker.swapPendingTokenFees, (tk, 100_000 ether, 1))
            );
            if (ok) {
                ++okRuns;
                assertEq(d.pendingParkedNotification(), feeRouter.creatorFees(address(d)), "release not tagged");
            }
            vm.revertToState(snap);
        }
        assertGt(okRuns, 100, "vacuous");
    }

    function test_GasSweep_syncCannotSkipSwapOrStream() public {
        _launch(address(wokb), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(100_000 ether);
        uint256 okRuns;
        for (uint256 g = 1_400_000; g < 2_400_000; g += 1_000) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(d).call{gas: g}(abi.encodeCall(d.syncRewards, ()));
            if (ok) {
                ++okRuns;
                assertEq(locker.pendingTokenFees(tk), 0, "swap starved");
                assertGt(d.streamedReserve(), 6 ether, "stream skipped");
            }
            vm.revertToState(snap);
        }
        assertGt(okRuns, 100, "vacuous");
    }

    // ───────────────────────── Sniping ─────────────────────────

    /// Nobody syncs for 3 days, then a whale buys 90% and closes the round 5 minutes later.
    function test_UnsyncedStream_lateWhaleGetsAlmostNothing() public {
        _launch(address(wokb), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(500_000 ether);
        d.syncRewards();
        uint256 pot = d.streamedReserve();
        assertGt(pot, 30 ether);
        vm.warp(block.timestamp + 3 days);
        _give(whale, 9_000_000 ether);
        vm.warp(block.timestamp + 300);
        _twap(300);
        d.syncRewards();
        uint256 w = d.pendingRewards(whale);
        assertLt(w, pot * 150 / 10_000, "whale under 1.5% of the pot");
        assertApproxEqAbs(w + d.pendingRewards(loyal), pot, 10, "nothing lost");
    }

    /// Everyone left while a stream was running: the first new holder, even with 1 wei, takes what vested.
    function test_ZeroHolderState_firstDustHolderTakesVestedStream() public {
        _launch(address(wokb), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _park(500_000 ether);
        d.syncRewards();
        uint256 pot = d.streamedReserve();
        vm.prank(loyal);
        IERC20(tk).transfer(v, 1_000_000 ether);
        assertEq(d.totalEligibleSupply(), 0);
        vm.warp(block.timestamp + 2 days);
        _twap(300);
        d.syncRewards();
        assertEq(d.undistributed(), pot, "carried, not lost");
        _give(whale, 1);
        vm.warp(block.timestamp + 300);
        _twap(300);
        d.syncRewards();
        assertApproxEqAbs(d.pendingRewards(whale), pot, 1, "1 wei holder takes all");
    }

    /// While the older stream would still run, a merged stream never vests faster than the two would separately
    /// (R^2/x + N^2/y >= (R+N)^2/(x+y)), so topping up cannot be used to speed up a payout. Never delays past 24h.
    function testFuzz_StreamMerge(uint256 a, uint256 b, uint256 gap, uint256 dt) public {
        a = bound(a, 1_000 ether, 400_000 ether);
        b = bound(b, 1_000 ether, 400_000 ether);
        gap = bound(gap, 1, 1 days - 1);
        dt = bound(dt, 1, 1 days - gap);
        _launch(address(wokb), true);
        _spot(10_000);
        _park(a + b);
        uint256 t0 = block.timestamp;
        // _park() left everything parked; release a, then b after gap
        vm.prank(creator);
        locker.swapPendingTokenFees(tk, a, 1);
        MockV3Pool(v).setTwapWithAge(tick, 31); // keep sync from auto-swapping b
        d.syncRewards();
        uint256 potA = d.streamedReserve();
        vm.warp(t0 + gap);
        _twap(300);
        _spot(10_000);
        vm.prank(creator);
        locker.swapPendingTokenFees(tk, b, 1);
        _twap(31);
        d.syncRewards();
        uint256 potB = d.totalReceived() - potA;
        uint256 rem = uint256(d.streamEnd()) - block.timestamp;
        assertLe(rem, 1 days);
        vm.warp(block.timestamp + dt);
        _twap(31);
        d.syncRewards();
        uint256 sepA = potA * Math.min(gap + dt, 1 days) / 1 days;
        uint256 sepB = potB * Math.min(dt, 1 days) / 1 days;
        // the merged end is rounded to whole seconds, worth at most about one second of vesting
        assertLe(d.undistributed(), sepA + sepB + 2 * (potA + potB) / rem + 2, "faster than separate streams");
        assertEq(d.undistributed() + d.streamedReserve(), potA + potB, "conserved");
    }

    // ───────────────────────── Issuer pause / freeze ─────────────────────────

    function test_QuotePause_transfersKeepWorking_nothingLost() public {
        _launch(address(usd), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _accrue(0, 100e6);
        usd.setPaused(true);
        vm.warp(block.timestamp + 300);
        vm.expectRevert(HolderDividendPool.CollectionFailed.selector);
        d.syncRewards();
        vm.prank(loyal);
        IERC20(tk).transfer(whale, 400_000 ether); // selling / sending still works
        usd.setPaused(false);
        d.syncRewards();
        assertApproxEqAbs(d.pendingRewards(loyal) + d.pendingRewards(whale), 70e6, 2, "all paid after unpause");
    }

    /// Issuer freezes only the shared LpLocker. Creator-tax dividends never touch the locker, but they sit behind
    /// syncRewards(), which needs the locker to succeed first.
    function test_LockerFrozen_taxDividendsStuckToo() public {
        _launch(address(usd), true);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        // 50 USD tax revenue, routed by TaxRouter straight to FeeRouter
        usd.mint(address(taxRouter), 50e6);
        vm.startPrank(address(taxRouter));
        usd.approve(address(feeRouter), 50e6);
        feeRouter.routeFeeToken(tk, address(d), address(usd), 50e6);
        vm.stopPrank();
        assertEq(feeRouter.creatorFeesQuote(address(d), address(usd)), 35e6);
        _accrue(0, 1); // 1 unit of LP fee is enough
        usd.setFrozen(address(locker), true);
        vm.warp(block.timestamp + 365 days);
        vm.expectRevert(HolderDividendPool.CollectionFailed.selector);
        d.syncRewards();
        assertEq(feeRouter.creatorFeesQuote(address(d), address(usd)), 35e6, "stuck behind sync");
    }

    // ───────────────────────── Reentrancy ─────────────────────────

    function test_ReentrantOkbClaim() public {
        _launch(address(wokb), true);
        ReentrantHolder h = new ReentrantHolder(d, locker, IERC20(tk));
        _give(address(h), 1_000_000 ether);
        _give(loyal, 1_000_000 ether);
        _spot(10_000);
        _accrue(0, 10 ether);
        vm.warp(block.timestamp + 300);
        d.syncRewards();
        h.go();
        assertTrue(h.moved(), "callback ran");
        assertFalse(h.claimReentered());
        assertFalse(h.syncReentered());
        assertFalse(h.swapReentered());
        assertApproxEqAbs(address(h).balance, 3.5 ether, 2);
        assertApproxEqAbs(d.pendingRewards(loyal), 3.5 ether, 2);
        assertEq(address(d).balance, d.totalReceived() - d.totalClaimed());
    }

    // ───────────────────────── Sandwich value ─────────────────────────

    /// Attacker sells `front`, calls sync (which sells the parked pile), buys back. Returns quote profit.
    function _sandwich(uint256 front) internal returns (int256 profit, uint256 quoteForHolders) {
        uint256 snap = vm.snapshotState();
        address atk = address(0xA77);
        _give(atk, front + 1);
        vm.startPrank(atk);
        IERC20(tk).approve(address(router), type(uint256).max);
        wokb.approve(address(router), type(uint256).max);
        uint256 got;
        if (front > 0) got = _sw(tk, address(wokb), front, atk);
        vm.stopPrank();
        d.syncRewards();
        quoteForHolders = d.totalReceived();
        if (front > 0) {
            // buy back exactly `front` tokens: binary search on quote in
            uint256 lo;
            uint256 hi = got * 2;
            for (uint256 i; i < 60; ++i) {
                uint256 mid = (lo + hi) / 2;
                uint256 s2 = vm.snapshotState();
                deal(address(wokb), atk, mid);
                vm.prank(atk);
                uint256 o = _sw(address(wokb), tk, mid, atk);
                vm.revertToState(s2);
                if (o >= front) hi = mid;
                else lo = mid;
            }
            profit = int256(got) - int256(hi);
        }
        vm.revertToState(snap);
    }

    function _sw(address i, address o, uint256 a, address to) internal returns (uint256) {
        return router.exactInputSingle(ISwapRouter02.ExactInputSingleParams(i, o, 10_000, to, a, 0, 0));
    }

    function test_SandwichProfit_measured() public {
        _launch(address(wokb), true);
        _spot(10_000);
        _park(900_000 ether);
        (, uint256 base) = _sandwich(0);
        emit log_named_decimal_uint("holders, no attack (OKB)", base, 18);
        for (uint256 f = 100_000 ether; f <= 900_000 ether; f += 200_000 ether) {
            (int256 pr, uint256 h) = _sandwich(f);
            emit log_named_decimal_int("spot=TWAP attacker profit", pr, 18);
            emit log_named_decimal_uint("  holders", h, 18);
        }
        (int256 best,) = _sandwich(300_000 ether);
        assertLt(best, int256(base / 50), "spot at TWAP: under 2% of the pile");
    }

    /// The 300s TWAP lags a pump, so the price limit sits far below spot and the sale can be sandwiched.
    function test_SandwichAfterPump_TwapLag() public {
        vm.pauseGasMetering();
        _launch(address(wokb), true);
        _spot(10_000);
        _park(900_000 ether);
        uint256[2] memory pump = [uint256(12_000), 15_000];
        for (uint256 k; k < 2; ++k) {
            _spot(pump[k]);
            (, uint256 base) = _sandwich(0);
            int256 best;
            uint256 bestF;
            uint256 left;
            for (uint256 f = 1_000_000 ether; f <= 9_000_000 ether; f += 1_000_000 ether) {
                (int256 pr, uint256 h) = _sandwich(f);
                if (pr > best) (best, bestF, left) = (pr, f, h);
            }
            emit log_named_uint("spot as bps of TWAP", pump[k]);
            emit log_named_decimal_uint("  holders without attack (OKB)", base, 18);
            emit log_named_decimal_uint("  holders with attack", left, 18);
            emit log_named_decimal_int("  attacker profit", best, 18);
            emit log_named_decimal_uint("  tokens attacker sold first", bestF, 18);
            assertGt(best, 0);
            assertLt(left, base);
        }
    }

    // ───────────────────────── Gas ─────────────────────────

    struct Obs {
        uint32 blockTimestamp;
        int56 tickCumulative;
        uint160 secondsPerLiquidityCumulativeX128;
        bool initialized;
    }

    Obs[65535] internal obs;

    /// Same loop as Uniswap V3 Oracle.grow(): one fresh storage slot per observation.
    function _grow(uint16 from, uint16 to) external returns (uint256 g) {
        g = gasleft();
        for (uint16 i = from; i < to; ++i) {
            obs[i].blockTimestamp = 1;
        }
        g -= gasleft();
    }

    function test_Gas_ObservationSlots() public {
        emit log_named_uint("grow 1->32", this._grow(1, 32));
        emit log_named_uint("grow 32->300", this._grow(32, 300));
        vm.prank(creator);
        uint256 g = gasleft();
        factory.launchQuoted{value: 0.01 ether}("G", "G", "u", address(divFactory), 0, bytes32("g"), 0, address(wokb), 0, 0);
        emit log_named_uint("launch with mocks (no real pool, NPM or slots)", g - gasleft());
    }
}

/// Random activity with real swap maths. Tracks that transfers and syncs never revert.
contract V1_6Review_Handler is Test {
    V1_6Review_InvariantTest internal t;
    address[5] public users = [address(0x2001), address(0x2002), address(0x2003), address(0x2004), address(0x2005)];
    uint256 public syncs;
    uint256 public streams;
    uint256 public swaps;
    uint256 public rounds;

    constructor(V1_6Review_InvariantTest t_) {
        t = t_;
    }

    function buy(uint256 u, uint256 a) external {
        t.hGive(users[u % 5], bound(a, 1, 1_000_000 ether));
    }

    function move(uint256 u, uint256 w, uint256 a, bool all) external {
        t.hMove(users[u % 5], w % 6 == 5 ? address(0) : users[w % 5], a, all);
    }

    function accrue(uint256 a, uint256 q) external {
        t.hAccrue(bound(a, 0, 400_000 ether), bound(q, 0, 1 ether));
    }

    function warpBy(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 1, 10 hours));
    }

    function shortWarp(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 1, 400));
    }

    function price(uint256 bps, uint256 age) external {
        t.hPrice(bound(bps, 9_300, 12_000), uint32(bound(age, 30, 300)));
    }

    function sync() external {
        (bool str, bool closed) = t.hSync();
        ++syncs;
        if (str) ++streams;
        if (closed) ++rounds;
    }

    function swapParked(uint256 a) external {
        if (t.hSwap(a)) ++swaps;
    }

    function claim(uint256 u) external {
        t.hClaim(users[u % 5]);
    }
}

contract V1_6Review_InvariantTest is V1_6Review_Base {
    V1_6Review_Handler internal h;
    uint256 internal scale = 1;

    function _bal(address a) internal view returns (uint256) {
        return quote == address(wokb) ? a.balance : usd.balanceOf(a);
    }

    function setUp() public override {
        super.setUp();
        _setup();
        _spot(10_000);
        _twap(300);
        h = new V1_6Review_Handler(this);
        targetContract(address(h));
    }

    function _setup() internal virtual {
        _launch(address(wokb), true);
    }

    function hGive(address u, uint256 a) external {
        if (IERC20(tk).balanceOf(v) >= a) _give(u, a);
    }

    function hMove(address u, address w, uint256 a, bool all) external {
        uint256 b = IERC20(tk).balanceOf(u);
        if (b == 0) return;
        a = all ? b : bound(a, 1, b);
        vm.prank(u);
        IERC20(tk).transfer(w == address(0) ? v : w, a);
    }

    function hAccrue(uint256 a, uint256 q) external {
        if (IERC20(tk).balanceOf(address(npm)) < a + 100_000_000 ether) a = 0;
        _accrue(a / scale, q / scale);
    }

    function hPrice(uint256 bps, uint32 age) external {
        _spot(bps);
        _twap(age);
    }

    function hSync() external returns (bool, bool) {
        uint256 s = d.streamedReserve();
        uint256 r = d.currentRound();
        d.syncRewards();
        assertEq(d.pendingParkedNotification(), 0);
        return (d.streamedReserve() > s, d.currentRound() > r);
    }

    function hSwap(uint256 a) external returns (bool) {
        uint256 p = locker.pendingTokenFees(tk);
        if (p == 0) return false;
        vm.prank(creator);
        try locker.swapPendingTokenFees(tk, bound(a, 1, p), 1) returns (uint256) {
            return true;
        } catch {
            return false;
        }
    }

    function hClaim(address u) external {
        if (d.pendingRewards(u) > 0) d.claimFor(u);
    }

    /// forge-config: default.invariant.runs = 40
    /// forge-config: default.invariant.depth = 400
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_ConservedAndSolvent() public view {
        uint256 owed = d.undistributed() + d.streamedReserve();
        uint256 w;
        uint256 e;
        for (uint256 i; i < 5; ++i) {
            address u = h.users(i);
            owed += d.pendingRewards(u);
            (uint256 uw,) = d.roundWeight(u);
            w += uw;
            e += d.eligibleBalance(u);
            assertEq(d.eligibleBalance(u), IERC20(tk).balanceOf(u));
        }
        (, uint256 tw) = d.roundWeight(address(1));
        assertEq(w, tw, "weights add up");
        assertEq(e, d.totalEligibleSupply());
        uint256 accounted = d.totalReceived() - d.totalClaimed();
        assertEq(_bal(address(d)), accounted);
        assertLe(owed, accounted, "insolvent");
        assertLe(accounted - owed, 1e6, "rewards leaked");
        assertEq(IERC20(tk).balanceOf(address(locker)), locker.pendingTokenFees(tk));
        assertEq(IERC20(quote).balanceOf(address(locker)), 0);
        bool n = quote == address(wokb);
        uint256 credit = n ? feeRouter.creatorFees(address(d)) : feeRouter.creatorFeesQuote(address(d), quote);
        assertLe(d.pendingParkedNotification(), credit);
        assertEq(
            _bal(address(feeRouter)),
            credit + (n ? feeRouter.treasuryFees() : feeRouter.treasuryFeesQuote(quote))
                + (n ? feeRouter.pendingBuybackOKB() : feeRouter.pendingBuybackQuote(quote))
        );
    }

    function afterInvariant() public {
        emit log_named_uint("syncs", h.syncs());
        emit log_named_uint("streams queued", h.streams());
        emit log_named_uint("creator swaps", h.swaps());
        emit log_named_uint("rounds closed", h.rounds());
    }
}

/// Same run against a 6-decimal ERC20 quote, with the launch token as token1 and dollar-sized fees.
contract V1_6Review_InvariantUsdTest is V1_6Review_InvariantTest {
    function _setup() internal override {
        scale = 1e13;
        LIQ = 4e10;
        _launch(address(usd), false);
    }
}
