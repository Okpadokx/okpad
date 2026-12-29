// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {
    MockHookedLaunchToken,
    MockFeeRouter,
    MockLpLocker,
    RevertingRecipient
} from "./OKPadHolderDividends.t.sol";

contract DividendInvariantHandler is Test {
    HolderDividendPool public immutable pool;
    MockHookedLaunchToken public immutable token;
    MockFeeRouter public immutable feeRouter;
    address public immutable v3Pool;
    address[] public actors;

    constructor(
        HolderDividendPool pool_,
        MockHookedLaunchToken token_,
        MockFeeRouter feeRouter_,
        address v3Pool_,
        address[] memory actors_
    ) {
        pool = pool_;
        token = token_;
        feeRouter = feeRouter_;
        v3Pool = v3Pool_;
        actors = actors_;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function buy(uint256 actorSeed, uint256 amount) external {
        address u = actors[actorSeed % actors.length];
        uint256 avail = token.balanceOf(v3Pool);
        if (avail == 0) return;
        amount = bound(amount, 1, avail > 100_000_000 ether ? 100_000_000 ether : avail);
        vm.prank(v3Pool);
        token.transfer(u, amount);
    }

    function sellPartialOrFull(uint256 actorSeed, uint256 bps) external {
        address u = actors[actorSeed % actors.length];
        uint256 bal = token.balanceOf(u);
        if (bal == 0) return;
        bps = bound(bps, 1, 10_000);
        uint256 amt = (bal * bps) / 10_000;
        if (amt == 0) amt = bal; // full exit
        vm.prank(u);
        token.transfer(v3Pool, amt);
    }

    function transferBetweenUsers(uint256 fromSeed, uint256 toSeed, uint256 bps) external {
        address f = actors[fromSeed % actors.length];
        address t = actors[toSeed % actors.length];
        uint256 bal = token.balanceOf(f);
        if (bal == 0) return;
        bps = bound(bps, 1, 10_000);
        uint256 amt = (bal * bps) / 10_000;
        if (amt == 0) amt = bal;
        vm.prank(f);
        token.transfer(t, amt);
    }

    function burnTokens(uint256 actorSeed, uint256 bps) external {
        address u = actors[actorSeed % actors.length];
        uint256 bal = token.balanceOf(u);
        if (bal == 0) return;
        bps = bound(bps, 1, 5_000);
        uint256 amt = (bal * bps) / 10_000;
        if (amt == 0) return;
        address dead = pool.DEAD_ADDRESS();
        vm.prank(u);
        token.transfer(dead, amt);
    }

    function warpTime(uint256 delta) external {
        delta = bound(delta, 1, 10 days);
        skip(delta);
    }

    function addFeesAndSync(uint256 feeAmount) external {
        feeAmount = bound(feeAmount, 0, 50 ether);
        if (feeAmount > 0) {
            vm.deal(address(this), feeAmount);
            feeRouter.creditNative{value: feeAmount}(address(pool));
        }
        pool.syncRewards();
    }

    function batchClaimAll() external {
        pool.batchClaimFor(actors);
    }

    function singleClaim(uint256 actorSeed) external {
        address u = actors[actorSeed % actors.length];
        if (pool.pendingRewards(u) == 0) return;
        vm.prank(u);
        try pool.claim() {} catch {}
    }

    function reclaimExpiredAll() external {
        pool.batchReclaimExpired(actors);
    }
}

contract OKPadHolderDividendsInvariantTest is StdInvariant, Test {
    address internal owner = makeAddr("owner");
    address internal launchFactory = makeAddr("launchFactory");
    address internal v3Pool = makeAddr("v3Pool");
    address internal wokb = makeAddr("wokb");

    MockFeeRouter internal feeRouter;
    MockLpLocker internal lpLocker;
    HolderDividendFactory internal divFactory;
    MockHookedLaunchToken internal token;
    HolderDividendPool internal pool;
    DividendInvariantHandler internal handler;
    address[] internal actors;

    function setUp() public {
        vm.warp(1_700_000_000);
        feeRouter = new MockFeeRouter();
        lpLocker = new MockLpLocker(feeRouter);
        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            launchFactory,
            address(lpLocker),
            makeAddr("swapRouter"),
            makeAddr("positionManager"),
            makeAddr("v3Factory"),
            wokb
        );

        vm.prank(owner);
        divFactory.setTaxRouter(makeAddr("taxRouter"));

        token = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        pool = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(token), v3Pool, wokb)));
        token.setDividendPool(address(pool));

        actors.push(makeAddr("actor0"));
        actors.push(makeAddr("actor1"));
        actors.push(makeAddr("actor2"));
        actors.push(makeAddr("actor3"));
        actors.push(address(new RevertingRecipient()));

        handler = new DividendInvariantHandler(pool, token, feeRouter, v3Pool, actors);
        targetContract(address(handler));
    }

    function invariant_TotalEligibleSupply_MatchesBalances() public view {
        uint256 sumEligible = 0;
        for (uint256 i = 0; i < actors.length; ++i) {
            address a = actors[i];
            uint256 eb = pool.eligibleBalance(a);
            assertEq(eb, token.balanceOf(a), "eligibleBalance drifted from ERC20 balanceOf");
            sumEligible += eb;
        }
        assertEq(pool.totalEligibleSupply(), sumEligible, "totalEligibleSupply != sum(eligibleBalance)");
    }

    function invariant_LiveTotalWeight_MatchesSumOfActorWeights() public view {
        uint256 sumW = 0;
        (, uint256 totalW) = pool.roundWeight(actors[0]);
        for (uint256 i = 0; i < actors.length; ++i) {
            (uint256 uw,) = pool.roundWeight(actors[i]);
            sumW += uw;
        }
        assertEq(sumW, totalW, "sum(userWeight) != liveTotalWeight");
    }

    function invariant_StrictSolvency() public view {
        uint256 sumPending = 0;
        for (uint256 i = 0; i < actors.length; ++i) {
            sumPending += pool.pendingRewards(actors[i]);
        }
        uint256 poolBal = address(pool).balance;
        assertLe(
            sumPending + pool.undistributed(),
            poolBal,
            "STRICT SOLVENCY VIOLATED: pending + undistributed > balance"
        );
        assertLe(
            pool.totalReceived() - pool.totalClaimed(),
            poolBal,
            "accounted balance exceeds actual pool balance"
        );
    }

    function invariant_ExcludedAddressesHaveZeroEligibleAndZeroPending() public view {
        assertEq(pool.eligibleBalance(address(0)), 0);
        assertEq(pool.eligibleBalance(address(1)), 0);
        assertEq(pool.eligibleBalance(pool.DEAD_ADDRESS()), 0);
        assertEq(pool.eligibleBalance(v3Pool), 0);
        assertEq(pool.pendingRewards(address(0)), 0);
        assertEq(pool.pendingRewards(address(1)), 0);
        assertEq(pool.pendingRewards(pool.DEAD_ADDRESS()), 0);
        assertEq(pool.pendingRewards(v3Pool), 0);
    }
}
