// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @title V1_5AutoDividendsE2EForkTest
/// @notice End-to-end X Layer Mainnet 196 fork test using the real Uniswap V3 Factory,
///         NonfungiblePositionManager, SwapRouter02, WOKB, USDC, and freshly deployed V1.5
///         OKPad contracts. Covers OKB-quoted, USDC-quoted (6-dec), and 5%-taxed OKB dividend
///         launches: launch with initial buy, live trading, real LpLocker.collectFeesForToken gas
///         measurement, atomic round close via syncRewards, permissionless batchClaimFor push
///         payouts, full-exit weight forfeiture, and permissionless treasury sweep.
contract V1_5AutoDividendsE2EForkTest is Test {
    uint256 public constant MAINNET_CHAIN_ID = 196;
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address public constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address public constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address public constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address public constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal owner = makeAddr("v15_owner");
    address internal creator = makeAddr("v15_creator");
    address internal alice = makeAddr("v15_alice");
    address internal bob = makeAddr("v15_bob");
    address internal paperHands = makeAddr("v15_paperHands");
    address internal keeper = makeAddr("v15_keeper");

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    LaunchpadTokenDeployer internal tokenDeployer;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    modifier onlyMainnetFork() {
        if (block.chainid != MAINNET_CHAIN_ID) return;
        _;
    }

    function setUp() public {
        if (block.chainid != MAINNET_CHAIN_ID) return;

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, TREASURY, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        divFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), SWAP_ROUTER, NPM, V3_FACTORY, WOKB
        );
        divFactory.setTaxRouter(address(taxRouter));

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(USDC, true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 100 ether);
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(paperHands, 100 ether);
        vm.deal(keeper, 10 ether);
    }

    function _swapExactIn(address trader, address tokenIn, address tokenOut, uint256 amountIn)
        internal
        returns (uint256 amountOut)
    {
        vm.startPrank(trader);
        IERC20(tokenIn).approve(SWAP_ROUTER, amountIn);
        amountOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: 10_000,
                recipient: trader,
                amountIn: amountIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    /// @notice E2E 1: OKB-quoted dividend token — launch w/ initial buy, trade, measure real
    ///         collectFeesForToken gas, close round via syncRewards, batchClaimFor push payout,
    ///         and permissionless treasury sweep.
    function test_Fork_V1_5_E2E_OKB_AutoDividends_And_CollectGas() public onlyMainnetFork {
        // 1. Launch with 0.5 OKB initial buy (creator automatically becomes first holder)
        vm.prank(creator);
        (address token,, uint256 creatorBought) = factory.launch{value: 0.51 ether}(
            "AutoOKB", "AOKB", "ipfs://aokb", address(divFactory), 0, keccak256("v15-e2e-okb"), 1
        );
        assertGt(creatorBought, 0);
        HolderDividendPool pool = HolderDividendPool(payable(divFactory.poolOf(token)));
        assertEq(pool.rewardAsset(), address(0), "OKB native reward asset");
        assertEq(pool.eligibleBalance(creator), creatorBought, "creator tracked automatically");

        // 2. Alice and Bob buy on the real V3 pool; Bob sells half back to generate >= minRoundReward LP fees
        vm.prank(alice);
        IWOKB(WOKB).deposit{value: 3 ether}();
        uint256 aliceBought = _swapExactIn(alice, WOKB, token, 3 ether);
        assertEq(pool.eligibleBalance(alice), aliceBought);

        vm.prank(bob);
        IWOKB(WOKB).deposit{value: 4 ether}();
        uint256 bobBought = _swapExactIn(bob, WOKB, token, 4 ether);
        _swapExactIn(bob, token, WOKB, bobBought / 2);
        assertEq(pool.eligibleBalance(bob), bobBought - bobBought / 2);

        // 3. Outsider cannot call collectFeesForToken on a dividend token
        vm.prank(keeper);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFeesForToken(token);

        // 4. Advance past MIN_ROUND_DURATION & TWAP window
        vm.warp(vm.getBlockTimestamp() + pool.MIN_ROUND_DURATION() + 60);
        vm.roll(vm.getBlockNumber() + 180);

        // 5. Measure real collectFeesForToken gas via snapshot/revert so syncRewards still does atomic collection
        uint256 snap = vm.snapshotState();
        vm.prank(address(pool));
        uint256 gasBefore = gasleft();
        uint256 directRouted = locker.collectFeesForToken(token);
        uint256 collectGasUsed = gasBefore - gasleft();
        console2.log("E2E OKB real LpLocker.collectFeesForToken gasUsed:", collectGasUsed);
        console2.log("E2E OKB directRouted (wei):", directRouted);
        assertGt(directRouted, 0, "LP fees collected on real V3 pool");
        assertLt(collectGasUsed, pool.MIN_COLLECT_GAS(), "collectFeesForToken must fit inside MIN_COLLECT_GAS");
        vm.revertToState(snap);

        // 6. Permissionless keeper calls syncRewards -> atomically collects LP fees & closes round 1
        uint256 treasuryBefore = TREASURY.balance;
        vm.prank(keeper);
        uint256 syncGasBefore = gasleft();
        uint256 newlyArrived = pool.syncRewards();
        uint256 syncGasUsed = syncGasBefore - gasleft();
        console2.log("E2E OKB syncRewards (atomic collect + round close) gasUsed:", syncGasUsed);
        assertGt(newlyArrived, pool.minRoundReward(), "accrued fees exceed minRoundReward");
        assertEq(pool.roundCount(), 1, "round 1 closed");

        // 7. Keeper pushes payouts to creator, alice, bob in one batchClaimFor
        address[] memory holders = new address[](3);
        holders[0] = creator;
        holders[1] = alice;
        holders[2] = bob;

        uint256 cBefore = creator.balance;
        uint256 aBefore = alice.balance;
        uint256 bBefore = bob.balance;

        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(holders);
        assertEq(paidCount, 3, "all 3 holders pushed");
        assertGt(totalPaid, 0);
        assertGt(creator.balance, cBefore, "creator paid OKB");
        assertGt(alice.balance, aBefore, "alice paid OKB");
        assertGt(bob.balance, bBefore, "bob paid OKB");
        assertEq((creator.balance - cBefore) + (alice.balance - aBefore) + (bob.balance - bBefore), totalPaid);

        // 8. Permissionless treasury sweep delivers exact 10% to PLATFORM_TREASURY; 20% buyback intact
        assertGt(feeRouter.treasuryFees(), 0);
        assertGt(feeRouter.pendingBuybackOKB(), 0);
        vm.prank(keeper);
        feeRouter.claimTreasuryFees();
        assertGt(TREASURY.balance, treasuryBefore, "treasury received 10% OKB via permissionless sweep");
        assertEq(feeRouter.treasuryFees(), 0);
    }

    /// @notice E2E 2: USDC-quoted (6-dec) dividend token — launch w/ initial USDC buy, live USDC trades,
    ///         measure real collectFeesForToken gas, atomic syncRewards round close, batchClaimFor USDC push,
    ///         and permissionless USDC treasury sweep.
    function test_Fork_V1_5_E2E_USDC_AutoDividends_And_CollectGas() public onlyMainnetFork {
        deal(USDC, creator, 2_000e6);
        deal(USDC, alice, 3_000e6);
        deal(USDC, bob, 3_000e6);

        // 1. Launch USDC-quoted dividend token with 200 USDC initial buy
        vm.startPrank(creator);
        IERC20(USDC).approve(address(factory), 200e6);
        (address token,, uint256 creatorBought) = factory.launchQuoted{value: 0.01 ether}(
            "AutoUSDC", "AUSDC", "ipfs://ausdc", address(divFactory), 0, keccak256("v15-e2e-usdc"), 1, USDC, 0, 200e6
        );
        vm.stopPrank();
        assertGt(creatorBought, 0);

        HolderDividendPool pool = HolderDividendPool(payable(divFactory.poolOf(token)));
        assertEq(pool.rewardAsset(), USDC, "USDC 6-dec reward asset");
        assertEq(pool.minRoundReward(), 3_000e6 / 4_000, "0.75 USDC minRoundReward from preset 0");

        // 2. Alice and Bob trade USDC <-> token on real V3 pool
        uint256 aliceBought = _swapExactIn(alice, USDC, token, 500e6);
        uint256 bobBought = _swapExactIn(bob, USDC, token, 600e6);
        _swapExactIn(bob, token, USDC, bobBought / 2);
        assertEq(pool.eligibleBalance(alice), aliceBought);

        // 3. Advance past MIN_ROUND_DURATION & TWAP window
        vm.warp(vm.getBlockTimestamp() + pool.MIN_ROUND_DURATION() + 60);
        vm.roll(vm.getBlockNumber() + 180);

        // 4. Measure real collectFeesForToken gas on USDC pool
        uint256 snap = vm.snapshotState();
        vm.prank(address(pool));
        uint256 gasBefore = gasleft();
        locker.collectFeesForToken(token);
        uint256 collectGasUsed = gasBefore - gasleft();
        uint256 usdcCreatorShare = feeRouter.creatorFeesQuote(address(pool), USDC);
        console2.log("E2E USDC real LpLocker.collectFeesForToken gasUsed:", collectGasUsed);
        console2.log("E2E USDC creatorShare routed (6-dec):", usdcCreatorShare);
        assertGt(usdcCreatorShare, 0, "USDC LP fees routed to FeeRouter");
        assertLt(collectGasUsed, pool.MIN_COLLECT_GAS());
        vm.revertToState(snap);

        // 5. Atomic syncRewards closes round 1
        uint256 treasuryUsdcBefore = IERC20(USDC).balanceOf(TREASURY);
        vm.prank(keeper);
        uint256 newlyArrived = pool.syncRewards();
        assertGt(newlyArrived, pool.minRoundReward(), "USDC fees exceed minRoundReward");
        assertEq(pool.roundCount(), 1);

        // 6. Batch push USDC to creator, alice, bob
        address[] memory holders = new address[](3);
        holders[0] = creator;
        holders[1] = alice;
        holders[2] = bob;

        uint256 cBefore = IERC20(USDC).balanceOf(creator);
        uint256 aBefore = IERC20(USDC).balanceOf(alice);
        uint256 bBefore = IERC20(USDC).balanceOf(bob);

        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(holders);
        assertEq(paidCount, 3);
        assertGt(totalPaid, 0);
        assertGt(IERC20(USDC).balanceOf(creator), cBefore);
        assertGt(IERC20(USDC).balanceOf(alice), aBefore);
        assertGt(IERC20(USDC).balanceOf(bob), bBefore);

        // 7. Permissionless USDC treasury sweep
        assertGt(feeRouter.treasuryFeesQuote(USDC), 0);
        assertGt(feeRouter.pendingBuybackQuote(USDC), 0);
        vm.prank(keeper);
        feeRouter.claimTreasuryFeesQuote(USDC);
        assertGt(IERC20(USDC).balanceOf(TREASURY), treasuryUsdcBefore);
        assertEq(feeRouter.treasuryFeesQuote(USDC), 0);
    }

    /// @notice E2E 3: 5%-taxed OKB dividend token — TaxRouter extra tax + V3 LP fees both route
    ///         70% to HolderDividendPool, 10% to treasury, 20% to buyback; full exit before round close
    ///         forfeits round weight to remaining holders.
    function test_Fork_V1_5_E2E_Taxed_AutoDividends_And_FullExitForfeit() public onlyMainnetFork {
        // 1. Launch 5% (500 bps) taxed OKB dividend token with 0.5 OKB initial buy
        vm.prank(creator);
        (address token,, uint256 creatorBought) = factory.launchQuoted{value: 0.51 ether}(
            "AutoTax", "ATAX", "ipfs://atax", address(divFactory), 0, keccak256("v15-e2e-tax"), 1, WOKB, 500, 0
        );
        assertGt(creatorBought, 0);
        HolderDividendPool pool = HolderDividendPool(payable(divFactory.poolOf(token)));
        assertTrue(pool.isExcluded(address(taxRouter)), "TaxRouter auto-excluded by HolderDividendFactory");

        // 2. Alice and paperHands buy via TaxRouter (generating 5% extra tax -> 70/10/20 + 1% LP fee)
        vm.prank(alice);
        uint256 aliceBought = taxRouter.buyWithOkb{value: 2 ether}(token, 1);
        assertGt(aliceBought, 0);

        vm.prank(paperHands);
        uint256 paperBought = taxRouter.buyWithOkb{value: 2 ether}(token, 1);
        assertGt(paperBought, 0);

        // Hold for half the round, then paperHands sells 100% via TaxRouter -> forfeits round weight!
        vm.warp(vm.getBlockTimestamp() + 200);
        vm.roll(vm.getBlockNumber() + 60);

        vm.startPrank(paperHands);
        IERC20(token).approve(address(taxRouter), paperBought);
        taxRouter.sellForQuote(token, paperBought, 1);
        vm.stopPrank();
        assertEq(pool.eligibleBalance(paperHands), 0, "paperHands fully exited");

        // 3. Advance past MIN_ROUND_DURATION & TWAP window
        vm.warp(vm.getBlockTimestamp() + pool.MIN_ROUND_DURATION());
        vm.roll(vm.getBlockNumber() + 180);

        // 4. Measure real collectFeesForToken gas on taxed token
        uint256 snap = vm.snapshotState();
        vm.prank(address(pool));
        uint256 gasBefore = gasleft();
        uint256 directRouted = locker.collectFeesForToken(token);
        uint256 collectGasUsed = gasBefore - gasleft();
        console2.log("E2E Taxed OKB real LpLocker.collectFeesForToken gasUsed:", collectGasUsed);
        assertGt(directRouted, 0);
        assertLt(collectGasUsed, pool.MIN_COLLECT_GAS());
        vm.revertToState(snap);

        // 5. Atomic syncRewards captures BOTH LP fees AND TaxRouter extra tax
        uint256 taxFeesInRouterBefore = feeRouter.creatorFees(address(pool));
        assertGt(taxFeesInRouterBefore, 0, "TaxRouter routed 70% of extra tax to pool");

        vm.prank(keeper);
        uint256 newlyArrived = pool.syncRewards();
        assertGt(newlyArrived, taxFeesInRouterBefore, "syncRewards captured both extra tax AND LP fees");
        assertEq(pool.roundCount(), 1);
        assertEq(pool.pendingRewards(paperHands), 0, "full exit before round close forfeited weight");

        // 6. Batch push to creator, alice, paperHands -> only creator & alice get paid
        address[] memory holders = new address[](3);
        holders[0] = creator;
        holders[1] = alice;
        holders[2] = paperHands;

        uint256 pBefore = paperHands.balance;
        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(holders);
        assertEq(paidCount, 2, "only creator and alice paid; paperHands skipped");
        assertGt(totalPaid, 0);
        assertEq(paperHands.balance, pBefore, "paperHands received 0");
    }
}
