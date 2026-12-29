// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {MockWOKB, MockQuoteERC20, MockV3Factory, MockPositionManager, MockSwapRouter} from "./helpers/OKPadMocks.sol";

/// @title V1_2SecurityHardeningPassTest
/// @notice Non-fork adversarial, fuzz, and regression tests added during the V1.2 security pass.
///         Covers LaunchMath overflow/ordering boundaries, FeeRouter conservation & access control,
///         LpLocker permanent-lock invariants, TaxRouter tax conservation, and HolderDividendPool
///         multi-staker proportionality, solvency, and slot-reservation guarantees.
contract V1_2SecurityHardeningPassTest is Test {
    MockWOKB internal wokb;
    MockQuoteERC20 internal usdc;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = makeAddr("owner");
    address internal treasury = makeAddr("treasury");
    address internal creator = makeAddr("creator");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        wokb = new MockWOKB();
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(owner, address(feeRouter), address(factory), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb));

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 100 ether);
        vm.deal(attacker, 100 ether);
    }

    // -------------------------------------------------------------------------
    // 1. LaunchMath fuzzing across extreme decimal ratios & both token orderings
    // -------------------------------------------------------------------------

    function testFuzz_LaunchMath_ExtremeDecimalRatiosAndBothOrderings(uint256 startingMc, bool tokenIsToken0) public pure {
        // Covers 8-dec xBTC (~0.01 BTC = 1e6 sats) through 18-dec xStocks (~10M tokens = 1e25)
        startingMc = bound(startingMc, 1e4, 1e25);
        uint256 supply = 1_000_000_000 ether; // 1e27

        (int24 tickLower, int24 tickUpper, uint160 sqrtPriceX96) =
            LaunchMath.singleSidedRange(startingMc, supply, tokenIsToken0);

        assertLt(tickLower, tickUpper, "tickLower must be < tickUpper");
        assertEq(tickLower % 200, 0, "tickLower must align to 200 tick spacing");
        assertEq(tickUpper % 200, 0, "tickUpper must align to 200 tick spacing");
        assertGe(tickLower, LaunchMath.MIN_USABLE_TICK, "tickLower below min usable");
        assertLe(tickUpper, LaunchMath.MAX_USABLE_TICK, "tickUpper above max usable");
        assertGt(sqrtPriceX96, 0, "sqrtPriceX96 must be non-zero");

        if (tokenIsToken0) {
            assertEq(tickUpper, LaunchMath.MAX_USABLE_TICK, "token0 upper bound must be MAX_USABLE_TICK");
            assertLt(
                sqrtPriceX96,
                LaunchMath.getSqrtRatioAtTick(tickLower),
                "init price must sit strictly below tickLower for single-sided token0"
            );
        } else {
            assertEq(tickLower, LaunchMath.MIN_USABLE_TICK, "token1 lower bound must be MIN_USABLE_TICK");
            assertGt(
                sqrtPriceX96,
                LaunchMath.getSqrtRatioAtTick(tickUpper),
                "init price must sit strictly above tickUpper for single-sided token1"
            );
        }
    }

    function test_LaunchMath_Q192_Q128_BoundaryContinuity() public {
        // Right below 2^64 boundary (Q192 branch) vs right at 2^64 boundary (Q128 branch)
        uint160 below = LaunchMath.sqrtPriceX96FromAmounts((1 << 64) - 1, 1);
        uint160 atBound = LaunchMath.sqrtPriceX96FromAmounts(1 << 64, 1);
        assertGe(atBound, below, "monotonic across Q192->Q128 branch crossover");
        assertEq(uint256(atBound), uint256(1) << 128, "sqrt(2^64) * 2^96 == 2^128");

        // Ratio >= 2^128 must revert (cannot fit in uint160)
        vm.expectRevert(LaunchMath.BadAmount.selector);
        this.callSqrtPrice(uint256(1) << 128, 1);

        // Zero inputs must revert
        vm.expectRevert(LaunchMath.BadAmount.selector);
        this.callSqrtPrice(0, 1);
        vm.expectRevert(LaunchMath.BadAmount.selector);
        this.callSqrtPrice(1, 0);
    }

    function callSqrtPrice(uint256 a1, uint256 a0) external pure returns (uint160) {
        return LaunchMath.sqrtPriceX96FromAmounts(a1, a0);
    }

    // -------------------------------------------------------------------------
    // 2. FeeRouter fuzz conservation, multi-quote isolation & strict guards
    // -------------------------------------------------------------------------

    function testFuzz_FeeRouter_NativeAndQuoteConservation(uint96 nativeAmt1, uint96 nativeAmt2, uint96 usdcAmt) public {
        nativeAmt1 = uint96(bound(nativeAmt1, 1, 50 ether));
        nativeAmt2 = uint96(bound(nativeAmt2, 1, 50 ether));
        usdcAmt = uint96(bound(usdcAmt, 1, 1_000_000e6));

        vm.prank(creator);
        (address tokOkb,,) = factory.launch{value: 0.01 ether}("OKB Tok", "OKBT", "", creator, 0, bytes32("o1"), 0);
        vm.prank(creator);
        (address tokUsdc,,) =
            factory.launchQuoted{value: 0.01 ether}("USDC Tok", "USDCT", "", creator, 0, bytes32("u1"), 0, address(usdc), 0, 0);

        vm.deal(address(locker), uint256(nativeAmt1) + uint256(nativeAmt2));
        vm.startPrank(address(locker));
        feeRouter.routeFee{value: nativeAmt1}(tokOkb, creator);
        feeRouter.routeFee{value: nativeAmt2}(tokOkb, creator);
        vm.stopPrank();

        uint256 totalNative = uint256(nativeAmt1) + uint256(nativeAmt2);
        assertEq(
            feeRouter.creatorFees(creator) + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB(),
            totalNative,
            "native fee split must conserve every wei"
        );
        assertEq(address(feeRouter).balance, totalNative, "FeeRouter native balance must equal obligations");

        usdc.mint(address(locker), usdcAmt);
        vm.startPrank(address(locker));
        usdc.approve(address(feeRouter), usdcAmt);
        feeRouter.routeFeeToken(tokUsdc, creator, address(usdc), usdcAmt);
        vm.stopPrank();

        assertEq(
            feeRouter.creatorFeesQuote(creator, address(usdc)) + feeRouter.treasuryFeesQuote(address(usdc))
                + feeRouter.pendingBuybackQuote(address(usdc)),
            usdcAmt,
            "ERC-20 quote fee split must conserve every smallest unit"
        );
        assertEq(usdc.balanceOf(address(feeRouter)), usdcAmt, "FeeRouter quote balance must equal obligations");
    }

    function test_FeeRouter_RejectsDirectNativeFromNonWokb() public {
        vm.prank(attacker);
        (bool ok,) = address(feeRouter).call{value: 1 ether}("");
        assertFalse(ok, "direct native transfer from non-WOKB must revert");
    }

    function test_FeeRouter_AccessControlAndOneShotLocks() public {
        vm.startPrank(attacker);
        vm.expectRevert();
        feeRouter.setWiring(attacker, attacker);
        vm.expectRevert();
        feeRouter.setTaxRouter(attacker);
        vm.expectRevert();
        feeRouter.setAndLockMainToken(attacker);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFeesQuote(address(usdc));
        vm.stopPrank();

        // Owner cannot re-wire or re-set taxRouter after one-shot lock
        vm.startPrank(owner);
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(address(factory), address(locker));
        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(address(taxRouter));
        vm.stopPrank();

        // Lock a valid WOKB mainToken, verify zero minTokensOut reverts
        vm.prank(creator);
        (address mainTok,,) = factory.launch{value: 0.01 ether}("Main", "MAIN", "", creator, 0, bytes32("m1"), 0);
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainTok);

        vm.startPrank(owner);
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurn(1, 0);
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurnQuote(address(usdc), 1, abi.encodePacked(address(usdc), uint24(500), address(wokb)), 1, 0);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 3. LpLocker permanent-lock & access guards
    // -------------------------------------------------------------------------

    function test_LpLocker_PermanentLockAndGuards() public {
        vm.prank(owner);
        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        locker.setFactory(address(factory));

        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        locker.lockPosition(attacker, 1);

        vm.prank(attacker);
        vm.expectRevert(LpLocker.UnexpectedNft.selector);
        locker.onERC721Received(attacker, attacker, 1, "");

        vm.prank(creator);
        (address tok, uint256 posId,) = factory.launch{value: 0.01 ether}("LockTest", "LOCK", "", creator, 0, bytes32("l1"), 0);

        assertEq(npm.ownerOf(posId), address(locker), "LP NFT permanently owned by locker");
        assertEq(locker.positionOf(tok), posId);

        // Zero accrued fees must revert with NothingToCollect
        vm.expectRevert(LpLocker.NothingToCollect.selector);
        locker.collectFees(posId);

        // Unknown tokenId must revert with UnknownToken
        vm.expectRevert(LpLocker.UnknownToken.selector);
        locker.collectFees(999_999);
    }

    // -------------------------------------------------------------------------
    // 4. TaxRouter fuzz tax conservation & slippage guards
    // -------------------------------------------------------------------------

    function testFuzz_TaxRouter_BuyAndSellTaxConservation(uint16 taxBps, uint64 buyAmt) public {
        taxBps = uint16(bound(taxBps, 0, 500));
        buyAmt = uint64(bound(buyAmt, 0.001 ether, 2 ether));

        vm.prank(creator);
        (address tok,,) = factory.launchQuoted{value: 0.01 ether}(
            "TaxFuzz", "TAXF", "", creator, 0, bytes32(uint256(taxBps) + 100), 0, address(wokb), taxBps, 0
        );
        // Seed mock swap router with launch tokens and WOKB for bidirectional swaps
        npm.seedRouter(tok, address(swapRouter), 500_000_000 ether);
        vm.deal(address(this), 10 ether);
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        uint256 expectedTax = (uint256(buyAmt) * taxBps) / 10_000;
        uint256 expectedSwapIn = uint256(buyAmt) - expectedTax;

        uint256 feeBefore = feeRouter.totalFeesCollected();
        vm.prank(attacker);
        uint256 tokensOut = taxRouter.buyWithOkb{value: buyAmt}(tok, 1);

        assertEq(tokensOut, expectedSwapIn * 10_000, "exact post-tax swap output");
        assertEq(feeRouter.totalFeesCollected() - feeBefore, expectedTax, "exact buy tax routed to FeeRouter");

        // Slippage check must revert if minQuoteOut exceeds post-tax sell output
        vm.startPrank(attacker);
        IERC20(tok).approve(address(taxRouter), tokensOut);
        uint256 rawSellOut = tokensOut / 10_000;
        uint256 sellTax = (rawSellOut * taxBps) / 10_000;
        uint256 netSellOut = rawSellOut - sellTax;
        if (netSellOut > 0) {
            vm.expectRevert(TaxRouter.Slippage.selector);
            taxRouter.sellForQuote(tok, tokensOut, netSellOut + 1);
        }
        uint256 actualSellOut = taxRouter.sellForQuote(tok, tokensOut, netSellOut);
        vm.stopPrank();

        assertEq(actualSellOut, netSellOut, "exact post-tax sell output");
        assertEq(feeRouter.totalFeesCollected() - feeBefore, expectedTax + sellTax, "exact total buy+sell tax routed");
    }

    // -------------------------------------------------------------------------
    // 5. HolderDividendPool multi-staker proportional fuzzing & solvency
    // -------------------------------------------------------------------------

    function testFuzz_HolderDividendPool_ProportionalSplitAndSolvency(
        uint64 s1,
        uint64 s2,
        uint64 reward1,
        uint64 reward2
    ) public {
        s1 = uint64(bound(s1, 1e12, 100_000e18));
        s2 = uint64(bound(s2, 1e12, 100_000e18));
        reward1 = uint64(bound(reward1, 0.02 ether, 10 ether));
        reward2 = uint64(bound(reward2, 1e12, 10 ether));

        address alice = makeAddr("alice");
        address bob = makeAddr("bob");

        bytes32 salt = bytes32("divfuzz");
        address predTok = factory.predictToken(creator, "DivFuzz", "DIVF", salt);
        address predPool = divFactory.predictPool(predTok);

        vm.prank(creator);
        (address tok,,) = factory.launch{value: 0.01 ether}("DivFuzz", "DIVF", "", predPool, 0, salt, 0);
        assertEq(tok, predTok);

        HolderDividendPool pool = HolderDividendPool(payable(divFactory.poolOf(tok)));
        assertEq(address(pool), predPool);
        npm.seedRouter(tok, alice, s1);
        npm.seedRouter(tok, bob, s2);

        // Hold for at least MIN_ROUND_DURATION so a round can close (anti-sniping protection)
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());

        // Route two waves of native fees through FeeRouter
        vm.deal(address(locker), uint256(reward1) + uint256(reward2));
        vm.startPrank(address(locker));
        feeRouter.routeFee{value: reward1}(tok, predPool);
        feeRouter.routeFee{value: reward2}(tok, predPool);
        vm.stopPrank();

        uint256 totalCreatorShare = feeRouter.creatorFees(predPool);
        pool.syncRewards();

        vm.prank(alice);
        uint256 aliceClaimed = pool.claim();
        vm.prank(bob);
        uint256 bobClaimed = pool.claim();

        // Pro-rata conservation: sum of claims <= totalCreatorShare, with at most 2 wei floor dust
        assertLe(aliceClaimed + bobClaimed, totalCreatorShare, "claims must never exceed received rewards");
        assertGe(aliceClaimed + bobClaimed + 2, totalCreatorShare, "dust must be bounded by <= 2 wei");

        (,,,,,,, uint256 totalReceived, uint256 totalClaimed,) = pool.streamInfo();
        assertEq(totalReceived, totalCreatorShare);
        assertEq(totalClaimed, aliceClaimed + bobClaimed);
        assertGe(address(pool).balance, totalReceived - totalClaimed, "pool must remain solvent");
    }

    function test_HolderDividendPool_SlotReservationAndCloneSecurity() public {
        // Implementation cannot be initialized directly
        HolderDividendPool impl = HolderDividendPool(payable(divFactory.poolImplementation()));
        address[] memory empty = new address[](0);
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        impl.initialize(address(1), address(0), address(2), address(feeRouter), address(factory), empty);

        // Clone deployed atomically at launch cannot be re-initialized
        vm.prank(creator);
        (address tok,,) = factory.launchQuoted{value: 0.01 ether}(
            "SlotTok", "SLOT", "", address(divFactory), 0, bytes32("slot1"), 0, address(usdc), 0, 0
        );
        HolderDividendPool pool = HolderDividendPool(payable(divFactory.poolOf(tok)));
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        pool.initialize(tok, address(usdc), address(2), address(feeRouter), address(factory), empty);

        // Primary ERC-20 quote (USDC) is bound as the pool's single rewardAsset
        assertEq(pool.rewardAsset(), address(usdc), "primary quote USDC bound as rewardAsset");
    }
}
