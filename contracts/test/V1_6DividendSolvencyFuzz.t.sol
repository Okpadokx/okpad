// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Smart-wallet actor that can toggle rejecting native OKB to test failed-push isolation & 90-day reclaim.
contract ToggleNativeReceiver {
    bool public acceptNative;

    function setAccept(bool accept_) external {
        acceptNative = accept_;
    }

    function transferToken(address token, address to, uint256 amount) external {
        IERC20(token).transfer(to, amount);
    }

    function callClaim(address pool) external returns (uint256) {
        return HolderDividendPool(payable(pool)).claim();
    }

    receive() external payable {
        if (!acceptNative) revert("reject native");
    }
}

/// @title V1_6DividendSolvencyFuzzTest
/// @notice Stateless fuzz tests proving HolderDividendPool can always pay every wei it owes across
///         native OKB and ERC-20 quote pools, remainder carries, failed pushes, and 90-day reclaims.
contract V1_6DividendSolvencyFuzzTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);

    function setUp() public {
        vm.warp(100_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb),
            address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 100 ether);
        vm.deal(address(this), 10_000 ether);
        vm.deal(address(wokb), 10_000 ether);
    }

    function _launch(address quoteAsset, bytes32 salt)
        internal
        returns (LaunchpadToken token, HolderDividendPool pool, address v3Pool)
    {
        vm.prank(creator);
        (address t,,) = factory.launchQuoted{value: 0.01 ether}(
            "SolvTok", "SLV", "", address(divFactory), 0, salt, 0, quoteAsset, 0, 0
        );
        token = LaunchpadToken(t);
        pool = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        v3Pool = v3Factory.getPool(t, quoteAsset, 10_000);
        uint256 npmBal = token.balanceOf(address(npm));
        if (npmBal > 0) {
            vm.prank(address(npm));
            token.transfer(v3Pool, npmBal);
        }
    }

    /// @notice Fuzz native OKB multi-round solvency: random balances, warps, transfers, exits, burns, and rewards.
    ///         Verifies pool balance >= sum(pending) + undistributed AND every actor can actually claim in full.
    function testFuzz_Solvency_NativeOKB_MultiRound(
        uint256 b0,
        uint256 b1,
        uint256 b2,
        uint256 r1,
        uint256 r2,
        uint256 r3,
        uint256 dt1,
        uint256 dt2,
        uint256 dt3,
        uint8 exitMask
    ) public {
        b0 = bound(b0, 1 ether, 200_000_000 ether);
        b1 = bound(b1, 1 ether, 200_000_000 ether);
        b2 = bound(b2, 1 ether, 200_000_000 ether);
        r1 = bound(r1, 0.01 ether, 25 ether);
        r2 = bound(r2, 0.01 ether, 25 ether);
        r3 = bound(r3, 0.01 ether, 25 ether);
        dt1 = bound(dt1, 300, 7 days);
        dt2 = bound(dt2, 300, 7 days);
        dt3 = bound(dt3, 300, 7 days);

        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) = _launch(address(wokb), bytes32("fuzz-okb"));

        address[3] memory actors = [address(0x2001), address(0x2002), address(0x2003)];
        uint256[3] memory initBals = [b0, b1, b2];

        for (uint256 i = 0; i < 3; ++i) {
            vm.prank(v3Pool);
            token.transfer(actors[i], initBals[i]);
        }

        // Round 1
        skip(dt1 / 2);
        if ((exitMask & 1) != 0) {
            // Actor 0 full exit before close
            uint256 a0Bal = token.balanceOf(actors[0]);
            vm.prank(actors[0]);
            token.transfer(v3Pool, a0Bal);
        } else {
            // Actor 0 partial transfer to Actor 1
            vm.prank(actors[0]);
            token.transfer(actors[1], initBals[0] / 3);
        }
        skip(dt1 - dt1 / 2);
        (bool ok1,) = address(pool).call{value: r1}("");
        assertTrue(ok1);
        pool.syncRewards();
        _assertNativeSolvency(pool, actors);

        // Round 2
        if ((exitMask & 2) != 0) {
            // Actor 2 burns half
            uint256 a2Half = token.balanceOf(actors[2]) / 2;
            vm.prank(actors[2]);
            token.burn(a2Half);
        }
        if ((exitMask & 4) != 0 && pool.pendingRewards(actors[1]) > 0) {
            pool.claimFor(actors[1]);
        }
        skip(dt2);
        (bool ok2,) = address(pool).call{value: r2}("");
        assertTrue(ok2);
        pool.syncRewards();
        _assertNativeSolvency(pool, actors);

        // Round 3
        if ((exitMask & 8) != 0) {
            // Actor 0 re-enters
            vm.prank(v3Pool);
            token.transfer(actors[0], 5_000_000 ether);
        }
        skip(dt3);
        (bool ok3,) = address(pool).call{value: r3}("");
        assertTrue(ok3);
        pool.syncRewards();
        _assertNativeSolvency(pool, actors);

        // Final full drain: every actor with pendingRewards > 0 MUST be able to claim exact pending amount
        for (uint256 i = 0; i < 3; ++i) {
            uint256 p = pool.pendingRewards(actors[i]);
            if (p > 0) {
                uint256 pre = actors[i].balance;
                uint256 got = pool.claimFor(actors[i]);
                assertEq(got, p, "claimed != pendingRewards");
                assertEq(actors[i].balance - pre, p, "native balance delta mismatch");
                assertEq(pool.pendingRewards(actors[i]), 0, "pending not zero after claim");
            }
        }
        assertGe(address(pool).balance, pool.undistributed(), "balance < undistributed after full drain");
    }

    /// @notice Fuzz 6-decimal ERC-20 quote multi-round solvency and full claimability.
    function testFuzz_Solvency_ERC20Quote_MultiRound(
        uint256 b0,
        uint256 b1,
        uint256 r1,
        uint256 r2,
        uint256 dt1,
        uint256 dt2
    ) public {
        b0 = bound(b0, 1 ether, 300_000_000 ether);
        b1 = bound(b1, 1 ether, 300_000_000 ether);
        r1 = bound(r1, 1e6, 100_000e6);
        r2 = bound(r2, 1e6, 100_000e6);
        dt1 = bound(dt1, 300, 3 days);
        dt2 = bound(dt2, 300, 3 days);

        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) = _launch(address(usdc), bytes32("fuzz-usdc"));

        address[2] memory actors = [address(0x3001), address(0x3002)];
        vm.prank(v3Pool);
        token.transfer(actors[0], b0);
        vm.prank(v3Pool);
        token.transfer(actors[1], b1);

        skip(dt1);
        usdc.mint(address(pool), r1);
        pool.syncRewards();

        // Mid-round rebalance
        vm.prank(actors[0]);
        token.transfer(actors[1], b0 / 2);

        skip(dt2);
        usdc.mint(address(pool), r2);
        pool.syncRewards();

        uint256 sumPending = pool.pendingRewards(actors[0]) + pool.pendingRewards(actors[1]);
        assertLe(sumPending + pool.undistributed(), usdc.balanceOf(address(pool)), "ERC20 solvency violated");

        for (uint256 i = 0; i < 2; ++i) {
            uint256 p = pool.pendingRewards(actors[i]);
            if (p > 0) {
                uint256 got = pool.claimFor(actors[i]);
                assertEq(got, p);
                assertEq(usdc.balanceOf(actors[i]), p);
            }
        }
        assertGe(usdc.balanceOf(address(pool)), pool.undistributed());
    }

    /// @notice Fuzz sub-wei remainder carry across 5 rounds with prime durations and huge unequal weights.
    function testFuzz_Solvency_SubWeiRemainderCarry(uint256 seedReward, uint256 b0, uint256 b1) public {
        b0 = bound(b0, 1, 500_000_000 ether);
        b1 = bound(b1, 1, 499_999_999 ether);

        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) = _launch(address(wokb), bytes32("fuzz-rem"));
        uint256 minR = pool.minRoundReward();
        uint256 baseReward = bound(seedReward, minR, minR + 10_000);

        address[2] memory actors = [address(0x4001), address(0x4002)];
        vm.prank(v3Pool);
        token.transfer(actors[0], b0);
        vm.prank(v3Pool);
        token.transfer(actors[1], b1);

        uint256[5] memory primes = [uint256(301), 307, 311, 313, 317];
        for (uint256 r = 0; r < 5; ++r) {
            skip(primes[r]);
            (bool ok,) = address(pool).call{value: baseReward + r}("");
            assertTrue(ok);
            pool.syncRewards();
        }

        uint256 p0 = pool.pendingRewards(actors[0]);
        uint256 p1 = pool.pendingRewards(actors[1]);
        assertLe(p0 + p1 + pool.undistributed(), address(pool).balance, "remainder carry broke solvency");

        if (p0 > 0) assertEq(pool.claimFor(actors[0]), p0);
        if (p1 > 0) assertEq(pool.claimFor(actors[1]), p1);
        assertLe(pool.totalClaimed(), pool.totalReceived());
    }

    /// @notice Fuzz failed-push isolation + fresh rewards + 90-day reclaim vs late self-claim.
    function testFuzz_Solvency_FailedPushAnd90DayReclaim(uint256 r1, uint256 r2, bool doReclaim) public {
        r1 = bound(r1, 0.05 ether, 10 ether);
        r2 = bound(r2, 0.05 ether, 10 ether);

        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) = _launch(address(wokb), bytes32("fuzz-fail"));
        ToggleNativeReceiver badWallet = new ToggleNativeReceiver();
        address goodWallet = address(0x5001);

        vm.prank(v3Pool);
        token.transfer(address(badWallet), 5_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(goodWallet, 5_000_000 ether);

        // Round 1: badWallet rejects native push -> isolated in _failedPayouts
        skip(600);
        (bool ok1,) = address(pool).call{value: r1}("");
        assertTrue(ok1);
        pool.syncRewards();

        address[] memory batch = new address[](2);
        batch[0] = address(badWallet);
        batch[1] = goodWallet;
        (uint256 paid1,) = pool.batchClaimFor(batch);
        assertEq(paid1, 1);
        (uint256 failedAmt, uint64 failedAt) = pool.failedPayoutOf(address(badWallet));
        assertGt(failedAmt, 0);
        assertGt(failedAt, 0);

        // Round 2: fresh rewards accrue; batchClaimFor fails again -> original failedAmt preserved, fresh stays separate
        skip(600);
        (bool ok2,) = address(pool).call{value: r2}("");
        assertTrue(ok2);
        pool.syncRewards();
        pool.batchClaimFor(batch);

        if (doReclaim) {
            skip(90 days);
            uint256 reclaimed = pool.reclaimExpired(address(badWallet));
            assertEq(reclaimed, failedAmt, "reclaimed != original isolated failedAmt");
            // badWallet now accepts native and claims its non-expired Round 2 fresh rewards!
            badWallet.setAccept(true);
            uint256 freshGot = badWallet.callClaim(address(pool));
            assertGt(freshGot, 0, "fresh rewards should not have been confiscated by Round 1 expiry");
            // Reclaimed funds are back in undistributed and strictly solvent
            assertGe(address(pool).balance, pool.undistributed());
            // Round 3 distributes the reclaimed funds cleanly
            skip(300);
            pool.syncRewards();
            if (pool.pendingRewards(goodWallet) > 0) pool.claimFor(goodWallet);
            if (pool.pendingRewards(address(badWallet)) > 0) badWallet.callClaim(address(pool));
        } else {
            // badWallet fixes itself before 90 days and claims both failed + fresh
            badWallet.setAccept(true);
            uint256 expected = pool.pendingRewards(address(badWallet));
            uint256 got = badWallet.callClaim(address(pool));
            assertEq(got, expected);
        }

        assertLe(
            pool.pendingRewards(address(badWallet)) + pool.pendingRewards(goodWallet) + pool.undistributed(),
            address(pool).balance,
            "solvency violated after failed-push flow"
        );
    }

    function _assertNativeSolvency(HolderDividendPool pool, address[3] memory actors) internal view {
        uint256 sumPending = 0;
        for (uint256 i = 0; i < 3; ++i) {
            sumPending += pool.pendingRewards(actors[i]);
        }
        assertLe(sumPending + pool.undistributed(), address(pool).balance, "STRICT SOLVENCY VIOLATED");
        assertLe(pool.totalReceived() - pool.totalClaimed(), address(pool).balance, "accounted > balance");
    }
}

/// @notice Stateful invariant handler exercising native OKB or ERC-20 HolderDividendPool under adversarial sequences.
contract V1_6DividendSolvencyHandler is Test {
    LaunchpadToken public immutable token;
    HolderDividendPool public immutable pool;
    address public immutable v3Pool;
    MockQuoteERC20 public immutable erc20Quote; // address(0) when native OKB
    ToggleNativeReceiver public immutable badActor;
    address[] public actors;

    constructor(
        LaunchpadToken token_,
        HolderDividendPool pool_,
        address v3Pool_,
        MockQuoteERC20 erc20Quote_,
        ToggleNativeReceiver badActor_,
        address[] memory actors_
    ) {
        token = token_;
        pool = pool_;
        v3Pool = v3Pool_;
        erc20Quote = erc20Quote_;
        badActor = badActor_;
        actors = actors_;
    }

    function _actor(uint256 idx) internal view returns (address) {
        return actors[idx % actors.length];
    }

    function buyFromPool(uint256 actorIdx, uint256 amount) external {
        uint256 poolBal = token.balanceOf(v3Pool);
        if (poolBal == 0) return;
        amount = bound(amount, 1, poolBal);
        vm.prank(v3Pool);
        token.transfer(_actor(actorIdx), amount);
    }

    function sellToPool(uint256 actorIdx, uint256 amount) external {
        address a = _actor(actorIdx);
        uint256 bal = token.balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(a);
        token.transfer(v3Pool, amount);
    }

    function fullExit(uint256 actorIdx) external {
        address a = _actor(actorIdx);
        uint256 bal = token.balanceOf(a);
        if (bal == 0) return;
        vm.prank(a);
        token.transfer(v3Pool, bal);
    }

    function transferBetween(uint256 fromIdx, uint256 toIdx, uint256 amount) external {
        address f = _actor(fromIdx);
        address t = _actor(toIdx);
        if (f == t) return;
        uint256 bal = token.balanceOf(f);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(f);
        token.transfer(t, amount);
    }

    function burnFromActor(uint256 actorIdx, uint256 amount) external {
        address a = _actor(actorIdx);
        uint256 bal = token.balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(a);
        token.burn(amount);
    }

    function warpTime(uint256 dt) external {
        dt = bound(dt, 1, 10 days);
        skip(dt);
    }

    function fundAndSync(uint256 amount) external {
        if (address(erc20Quote) == address(0)) {
            amount = bound(amount, 0.001 ether, 5 ether);
            vm.deal(address(this), amount);
            (bool ok,) = address(pool).call{value: amount}("");
            require(ok);
        } else {
            amount = bound(amount, 1e6, 5_000e6);
            erc20Quote.mint(address(pool), amount);
        }
        pool.syncRewards();
    }

    function claimSingle(uint256 actorIdx) external {
        address a = _actor(actorIdx);
        if (a == address(badActor) && address(erc20Quote) == address(0) && !badActor.acceptNative()) {
            return;
        }
        if (pool.pendingRewards(a) > 0) {
            pool.claimFor(a);
        }
    }

    function batchClaimAll() external {
        pool.batchClaimFor(actors);
    }

    function toggleBadActor(bool accept) external {
        badActor.setAccept(accept);
    }

    function tryReclaimBadActor() external {
        (uint256 amt, uint64 failedAt) = pool.failedPayoutOf(address(badActor));
        if (amt > 0 && failedAt > 0 && vm.getBlockTimestamp() >= uint256(failedAt) + pool.EXPIRY_DURATION()) {
            pool.reclaimExpired(address(badActor));
        }
    }
}

/// @title V1_6DividendSolvencyNativeInvariantTest
/// @notice Stateful invariant tests proving strict native OKB solvency across arbitrary call sequences.
contract V1_6DividendSolvencyNativeInvariantTest is Test {
    LaunchpadToken internal token;
    HolderDividendPool internal pool;
    address internal v3Pool;
    V1_6DividendSolvencyHandler internal handler;
    address[] internal actors;

    function setUp() public {
        vm.warp(100_000);
        MockWOKB wokb = new MockWOKB();
        MockV3Factory v3Factory = new MockV3Factory();
        MockPositionManager npm = new MockPositionManager(v3Factory);
        MockSwapRouter swapRouter = new MockSwapRouter(address(wokb));
        address owner = address(0xA11CE);
        address treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
        address creator = address(0xC0FFEE);

        FeeRouter feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        LpLocker locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        DirectLaunchFactory factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb), address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        TaxRouter taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        HolderDividendFactory divFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb)
        );

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        vm.stopPrank();

        vm.deal(creator, 10 ether);
        vm.prank(creator);
        (address t,,) = factory.launchQuoted{value: 0.01 ether}(
            "InvOKB", "IOKB", "", address(divFactory), 0, bytes32("inv-okb"), 0, address(wokb), 0, 0
        );
        token = LaunchpadToken(t);
        pool = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        v3Pool = v3Factory.getPool(t, address(wokb), 10_000);
        uint256 npmBal = token.balanceOf(address(npm));
        vm.prank(address(npm));
        token.transfer(v3Pool, npmBal);

        ToggleNativeReceiver badActor = new ToggleNativeReceiver();
        actors.push(address(0x6001));
        actors.push(address(0x6002));
        actors.push(address(0x6003));
        actors.push(address(badActor));

        handler = new V1_6DividendSolvencyHandler(token, pool, v3Pool, MockQuoteERC20(address(0)), badActor, actors);
        targetContract(address(handler));
    }

    function invariant_Native_StrictSolvency() public view {
        uint256 sumPending = 0;
        for (uint256 i = 0; i < actors.length; ++i) {
            sumPending += pool.pendingRewards(actors[i]);
        }
        uint256 bal = address(pool).balance;
        assertLe(sumPending + pool.undistributed(), bal, "NATIVE SOLVENCY VIOLATED");
        assertLe(pool.totalReceived() - pool.totalClaimed(), bal, "NATIVE ACCOUNTED > BALANCE");
    }

    function invariant_Native_EligibleSupplyAndWeightsExact() public view {
        uint256 sumEligible = 0;
        uint256 sumWeight = 0;
        (, uint256 liveTotalW) = pool.roundWeight(actors[0]);
        for (uint256 i = 0; i < actors.length; ++i) {
            uint256 eb = pool.eligibleBalance(actors[i]);
            assertEq(eb, token.balanceOf(actors[i]), "eligibleBalance != token.balanceOf");
            sumEligible += eb;
            (uint256 uw,) = pool.roundWeight(actors[i]);
            sumWeight += uw;
        }
        assertEq(pool.totalEligibleSupply(), sumEligible, "totalEligibleSupply mismatch");
        assertEq(sumWeight, liveTotalW, "sum(userWeight) != liveTotalWeight");
    }

    function invariant_Native_ExcludedAddressesZero() public view {
        assertEq(pool.pendingRewards(v3Pool), 0);
        assertEq(pool.pendingRewards(address(0)), 0);
        assertEq(pool.pendingRewards(pool.DEAD_ADDRESS()), 0);
        assertEq(pool.eligibleBalance(v3Pool), 0);
    }
}

/// @title V1_6DividendSolvencyERC20InvariantTest
/// @notice Stateful invariant tests proving strict ERC-20 quote solvency across arbitrary call sequences.
contract V1_6DividendSolvencyERC20InvariantTest is Test {
    LaunchpadToken internal token;
    HolderDividendPool internal pool;
    MockQuoteERC20 internal usdc;
    address internal v3Pool;
    V1_6DividendSolvencyHandler internal handler;
    address[] internal actors;

    function setUp() public {
        vm.warp(100_000);
        MockWOKB wokb = new MockWOKB();
        MockV3Factory v3Factory = new MockV3Factory();
        MockPositionManager npm = new MockPositionManager(v3Factory);
        MockSwapRouter swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        address owner = address(0xA11CE);
        address treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
        address creator = address(0xC0FFEE);

        FeeRouter feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        LpLocker locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        DirectLaunchFactory factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb), address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        TaxRouter taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        HolderDividendFactory divFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb)
        );

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 10 ether);
        vm.prank(creator);
        (address t,,) = factory.launchQuoted{value: 0.01 ether}(
            "InvUSDC", "IUSDC", "", address(divFactory), 0, bytes32("inv-usdc"), 0, address(usdc), 0, 0
        );
        token = LaunchpadToken(t);
        pool = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        v3Pool = v3Factory.getPool(t, address(usdc), 10_000);
        uint256 npmBal = token.balanceOf(address(npm));
        vm.prank(address(npm));
        token.transfer(v3Pool, npmBal);

        ToggleNativeReceiver extraActor = new ToggleNativeReceiver();
        actors.push(address(0x7001));
        actors.push(address(0x7002));
        actors.push(address(0x7003));
        actors.push(address(extraActor));

        handler = new V1_6DividendSolvencyHandler(token, pool, v3Pool, usdc, extraActor, actors);
        targetContract(address(handler));
    }

    function invariant_ERC20_StrictSolvency() public view {
        uint256 sumPending = 0;
        for (uint256 i = 0; i < actors.length; ++i) {
            sumPending += pool.pendingRewards(actors[i]);
        }
        uint256 bal = usdc.balanceOf(address(pool));
        assertLe(sumPending + pool.undistributed(), bal, "ERC20 SOLVENCY VIOLATED");
        assertLe(pool.totalReceived() - pool.totalClaimed(), bal, "ERC20 ACCOUNTED > BALANCE");
    }

    function invariant_ERC20_EligibleSupplyAndWeightsExact() public view {
        uint256 sumEligible = 0;
        uint256 sumWeight = 0;
        (, uint256 liveTotalW) = pool.roundWeight(actors[0]);
        for (uint256 i = 0; i < actors.length; ++i) {
            uint256 eb = pool.eligibleBalance(actors[i]);
            assertEq(eb, token.balanceOf(actors[i]), "eligibleBalance != token.balanceOf");
            sumEligible += eb;
            (uint256 uw,) = pool.roundWeight(actors[i]);
            sumWeight += uw;
        }
        assertEq(pool.totalEligibleSupply(), sumEligible, "totalEligibleSupply mismatch");
        assertEq(sumWeight, liveTotalW, "sum(userWeight) != liveTotalWeight");
    }
}
