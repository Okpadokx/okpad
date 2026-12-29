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

contract RejectOnceReceiver {
    bool public accept;
    function setAccept(bool a) external { accept = a; }
    receive() external payable {
        if (!accept) revert("no native");
    }
}

/// @title V1_6DividendPermissionlessNoKeeperTest
/// @notice Proves any holder can independently trigger rounds (syncRewards), claim rewards (claim / claimFor /
///         batchClaimFor), and reclaim expired failed pushes (reclaimExpired) with ZERO keeper or admin involvement.
contract V1_6DividendPermissionlessNoKeeperTest is Test {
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
    address internal alice = address(0x8001);
    address internal bob = address(0x8002);
    address internal carol = address(0x8003);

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

        vm.deal(creator, 50 ether);
        vm.deal(address(this), 500 ether);
        vm.deal(address(wokb), 500 ether);
    }

    function _launch(address quoteAsset, bytes32 salt)
        internal
        returns (LaunchpadToken token, uint256 posId, HolderDividendPool pool, address v3Pool)
    {
        vm.prank(creator);
        (address t, uint256 p,) = factory.launchQuoted{value: 0.01 ether}(
            "SelfTok", "SELF", "", address(divFactory), 0, salt, 0, quoteAsset, 0, 0
        );
        token = LaunchpadToken(t);
        posId = p;
        pool = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        v3Pool = v3Factory.getPool(t, quoteAsset, 10_000);
        uint256 npmBal = token.balanceOf(address(npm));
        if (npmBal > 0) {
            vm.prank(address(npm));
            token.transfer(v3Pool, npmBal);
        }
    }

    function _accrueQuote(address t, uint256 posId, uint128 q) internal {
        (,, address t0,,,,,,,,,) = npm.positions(posId);
        if (t0 == t) {
            npm.accrueFees(posId, 0, q);
        } else {
            npm.accrueFees(posId, q, 0);
        }
    }

    /// @notice 1. Native OKB: ordinary holder triggers syncRewards() (atomic LP collect + FeeRouter pull + round close)
    ///         and claims via claim() with zero keeper or admin calls.
    function test_NoKeeper_HolderTriggersRoundAndClaims_NativeOKB() public {
        (LaunchpadToken token, uint256 posId, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nk-okb"));

        vm.prank(v3Pool);
        token.transfer(alice, 3_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(bob, 7_000_000 ether);

        // Trading fees accrue in the locked V3 LP position
        skip(300);
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(npm), 10 ether);
        _accrueQuote(address(token), posId, 10 ether);

        // Alice (ordinary EOA holder) calls syncRewards() directly — NO keeper!
        vm.prank(alice);
        uint256 newlyArrived = pool.syncRewards();
        assertEq(newlyArrived, 7 ether, "70% of 10 OKB must arrive atomically");
        assertEq(pool.roundCount(), 1, "Round 1 must close");

        // Alice and Bob each claim directly
        vm.prank(alice);
        uint256 aliceGot = pool.claim();
        vm.prank(bob);
        uint256 bobGot = pool.claim();

        assertApproxEqAbs(aliceGot, 2.1 ether, 1e6, "alice gets 30% of 7 OKB");
        assertApproxEqAbs(bobGot, 4.9 ether, 1e6, "bob gets 70% of 7 OKB");
        assertEq(alice.balance, aliceGot);
        assertEq(bob.balance, bobGot);
    }

    /// @notice 2. ERC-20 quote (USDC): ordinary holder triggers syncRewards() and claims via claim() without a keeper.
    function test_NoKeeper_HolderTriggersRoundAndClaims_ERC20Quote() public {
        (LaunchpadToken token, uint256 posId, HolderDividendPool pool, address v3Pool) =
            _launch(address(usdc), bytes32("nk-usdc"));

        vm.prank(v3Pool);
        token.transfer(alice, 4_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(bob, 6_000_000 ether);

        skip(300);
        usdc.mint(address(npm), 1_000e6);
        _accrueQuote(address(token), posId, 1_000e6);

        // Bob (ordinary EOA holder) triggers round close
        vm.prank(bob);
        uint256 newlyArrived = pool.syncRewards();
        assertEq(newlyArrived, 700e6, "70% of 1,000 USDC must arrive atomically");
        assertEq(pool.roundCount(), 1);

        vm.prank(alice);
        uint256 aliceUsdc = pool.claim();
        vm.prank(bob);
        uint256 bobUsdc = pool.claim();

        assertApproxEqAbs(aliceUsdc, 280e6, 2);
        assertApproxEqAbs(bobUsdc, 420e6, 2);
        assertEq(usdc.balanceOf(alice), aliceUsdc);
        assertEq(usdc.balanceOf(bob), bobUsdc);
    }

    /// @notice 3. syncRewards() succeeds cleanly when LpLocker has NothingToCollect() and fees arrived directly.
    function test_NoKeeper_SyncRewardsWorksWithNothingToCollectInLocker() public {
        (LaunchpadToken token,, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nk-ntc"));

        vm.prank(v3Pool);
        token.transfer(alice, 5_000_000 ether);

        skip(300);
        // No fees in npm (NothingToCollect), direct reward transfer to pool
        (bool ok,) = address(pool).call{value: 1 ether}("");
        assertTrue(ok);

        vm.prank(alice);
        uint256 arrived = pool.syncRewards();
        assertEq(arrived, 1 ether);
        assertEq(pool.roundCount(), 1);

        vm.prank(alice);
        uint256 got = pool.claim();
        assertApproxEqAbs(got, 1 ether, 1e6);
    }

    /// @notice 4. Passive holder ignores 10 rounds, then triggers the 10th round and claims all 10 rounds in one tx.
    function test_NoKeeper_PassiveHolderClaims10RoundsInOneTx() public {
        (LaunchpadToken token,, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nk-10r"));

        vm.prank(v3Pool);
        token.transfer(alice, 5_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(bob, 5_000_000 ether);

        // 9 rounds closed by bob; alice never interacts
        for (uint256 r = 0; r < 9; ++r) {
            skip(300);
            (bool ok,) = address(pool).call{value: 0.5 ether}("");
            assertTrue(ok);
            vm.prank(bob);
            pool.syncRewards();
        }
        // 10th round closed by alice herself
        skip(300);
        (bool ok10,) = address(pool).call{value: 0.5 ether}("");
        assertTrue(ok10);
        vm.prank(alice);
        pool.syncRewards();

        assertEq(pool.roundCount(), 10);

        // Alice claims all 10 rounds (50% of 5.0 OKB = 2.5 OKB) in a single O(1) claim()
        vm.prank(alice);
        uint256 aliceGot = pool.claim();
        assertApproxEqAbs(aliceGot, 2.5 ether, 1e6);
        assertEq(pool.pendingRewards(alice), 0);
    }

    /// @notice 5. Any holder can permissionlessly call claimFor, batchClaimFor, and reclaimExpired after 90 days.
    function test_NoKeeper_PermissionlessClaimForBatchAndReclaimExpired() public {
        (LaunchpadToken token,, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nk-perm"));

        RejectOnceReceiver stuck = new RejectOnceReceiver();
        vm.prank(v3Pool);
        token.transfer(alice, 4_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(carol, 4_000_000 ether);
        vm.prank(v3Pool);
        token.transfer(address(stuck), 2_000_000 ether);

        skip(300);
        (bool ok,) = address(pool).call{value: 10 ether}("");
        assertTrue(ok);

        // Random non-holder / other holder bob triggers syncRewards + batchClaimFor
        vm.prank(bob);
        pool.syncRewards();

        address[] memory batch = new address[](3);
        batch[0] = alice;
        batch[1] = carol;
        batch[2] = address(stuck);
        vm.prank(bob);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(batch);
        assertEq(paidCount, 2, "alice and carol paid, stuck isolated");
        assertApproxEqAbs(totalPaid, 8 ether, 1e6);
        assertApproxEqAbs(alice.balance, 4 ether, 1e6);
        assertApproxEqAbs(carol.balance, 4 ether, 1e6);

        // After 90 days, ordinary holder alice permissionlessly reclaims stuck's expired payout
        skip(90 days);
        vm.prank(alice);
        uint256 reclaimed = pool.reclaimExpired(address(stuck));
        assertApproxEqAbs(reclaimed, 2 ether, 1e6);
        assertEq(pool.undistributed(), reclaimed);
    }

    /// @notice 6. Anti-OOG-griefing guard: syncRewards reverts if caller under-supplies gas (< MIN_COLLECT_GAS),
    ///         and succeeds with normal wallet gas.
    function test_NoKeeper_MinCollectGasEnforced() public {
        (LaunchpadToken token,, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nk-gas"));

        vm.prank(v3Pool);
        token.transfer(alice, 1_000_000 ether);
        skip(300);
        (bool ok,) = address(pool).call{value: 1 ether}("");
        assertTrue(ok);

        vm.prank(alice);
        vm.expectRevert(HolderDividendPool.InsufficientGasForCollection.selector);
        pool.syncRewards{gas: 500_000}();

        // Normal wallet gas succeeds
        vm.prank(alice);
        pool.syncRewards{gas: 2_500_000}();
        assertEq(pool.roundCount(), 1);
    }
}
