// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, stdError} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {IUniswapV3Pool} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockWOKB,
    MockQuoteERC20,
    MockV3Factory,
    MockPositionManager,
    MockSwapRouter
} from "./helpers/OKPadMocks.sol";

/// @title AuditEconomicHardeningTest
/// @notice Independent security & economic verification tests covering:
///   1. Exact 70/10/20 fee-split conservation across boundary & fuzzed values (zero wei lost).
///   2. Multi-decimal quote fee accounting (6, 8, 9, 18 decimals) including 1-wei dust.
///   3. Strict access-control and one-time lock immutability across Factory, FeeRouter, LpLocker.
///   4. HolderDividendPool 1e27 precision, dust retention in undistributed, multi-staker solvency,
///      and clone/implementation initialization guards.
///   5. LaunchMath single-sided tick alignment across 6/8/9/18-decimal presets and both token orders.
///   6. Reproducible evidence tests for non-critical V1.1 audit observations (without altering deployed ABI).
contract AuditEconomicHardeningTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal positionManager;
    MockSwapRouter internal swapRouter;

    FeeRouter internal feeRouter;
    LpLocker internal lpLocker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC0E4);
    address internal attacker = address(0xBAD1);
    address internal stakerA = address(0x1001);
    address internal stakerB = address(0x1002);
    address internal stakerC = address(0x1003);

    function setUp() public {
        vm.deal(owner, 100 ether);
        vm.deal(creator, 100 ether);
        vm.deal(attacker, 100 ether);
        vm.deal(treasury, 1 ether);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        positionManager = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        lpLocker = new LpLocker(owner, address(positionManager), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(lpLocker),
            address(positionManager),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        feeRouter.setWiring(address(factory), address(lpLocker));
        feeRouter.setTaxRouter(address(taxRouter));
        lpLocker.setFactory(address(factory));
        divFactory = new HolderDividendFactory(address(feeRouter), address(factory));
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 1. Exact 70/10/20 Fee Split Conservation (Boundary + Fuzz)
    // -------------------------------------------------------------------------

    function test_FeeSplitBoundaryValuesConserveExactTotal() public view {
        uint256[13] memory cases = [
            uint256(0),
            1,
            2,
            3,
            9,
            10,
            99,
            100,
            9_999,
            10_000,
            10_001,
            1 ether,
            uint256(type(uint128).max)
        ];

        for (uint256 i = 0; i < cases.length; i++) {
            uint256 fee = cases[i];
            (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(fee);
            assertEq(c + t + b, fee, "split must conserve every wei");
            assertEq(t, (fee * 1000) / 10_000, "treasury must be floor(10%)");
            assertEq(b, (fee * 2000) / 10_000, "buyback must be floor(20%)");
            assertGe(c, (fee * 7000) / 10_000, "rounding dust must favor creator, never lose wei");
            assertLe(c - (fee * 7000) / 10_000, 2, "creator rounding bonus bounded to <= 2 wei");
        }
    }

    function testFuzz_FeeSplitConservation(uint128 feeAmount) public view {
        uint256 fee = uint256(feeAmount);
        (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(fee);
        assertEq(c + t + b, fee);
        assertLe(t, fee);
        assertLe(b, fee);
        assertGe(c, (fee * 7000) / 10_000);
    }

    // -------------------------------------------------------------------------
    // 2. Multi-Decimal Quote Fee Accounting (6, 8, 9, 18 Decimals)
    // -------------------------------------------------------------------------

    function test_MultiDecimalQuoteFeeAccountingAndDust() public {
        uint8[4] memory decs = [uint8(6), uint8(8), uint8(9), uint8(18)];
        uint256[4] memory p0s = [uint256(3_000e6), uint256(6_200_000), uint256(50e9), uint256(2e18)];

        for (uint256 i = 0; i < decs.length; i++) {
            MockQuoteERC20 quote = new MockQuoteERC20("Quote", "QT", decs[i]);
            uint256 p0 = p0s[i];
            vm.prank(owner);
            factory.setQuote(address(quote), true, decs[i], p0, p0 * 3, p0 * 6);

            vm.prank(creator);
            (address tok,,) = factory.launchQuoted{value: 0.01 ether}(
                "MultiDec", "MDEC", "ipfs://m", creator, 0, bytes32(i + 1), 0, address(quote), 0, 0
            );

            // Route 1-wei dust + normal amount via authorized locker
            uint256[2] memory fees = [uint256(1), uint256(10 ** decs[i]) + 7];
            uint256 expectedCreator;
            uint256 expectedTreasury;
            uint256 expectedBuyback;

            for (uint256 j = 0; j < fees.length; j++) {
                uint256 amt = fees[j];
                quote.mint(address(lpLocker), amt);
                vm.startPrank(address(lpLocker));
                IERC20(address(quote)).approve(address(feeRouter), amt);
                feeRouter.routeFeeToken(tok, creator, address(quote), amt);
                vm.stopPrank();

                (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amt);
                expectedCreator += c;
                expectedTreasury += t;
                expectedBuyback += b;
            }

            assertEq(feeRouter.creatorFeesQuote(creator, address(quote)), expectedCreator);
            assertEq(feeRouter.treasuryFeesQuote(address(quote)), expectedTreasury);
            assertEq(feeRouter.pendingBuybackQuote(address(quote)), expectedBuyback);
            assertEq(
                quote.balanceOf(address(feeRouter)),
                expectedCreator + expectedTreasury + expectedBuyback,
                "FeeRouter ERC-20 balance must equal sum of all buckets"
            );

            vm.prank(creator);
            feeRouter.claimCreatorFeesQuote(address(quote));
            assertEq(quote.balanceOf(creator), expectedCreator);

            vm.prank(treasury);
            feeRouter.claimTreasuryFeesQuote(address(quote));
            assertEq(quote.balanceOf(treasury), expectedTreasury);

            assertEq(quote.balanceOf(address(feeRouter)), expectedBuyback);
        }
    }

    // -------------------------------------------------------------------------
    // 3. Access Control & Lock Immutability Negative Tests
    // -------------------------------------------------------------------------

    function test_AccessControlAndLockImmutability() public {
        // FeeRouter one-time locks cannot be re-invoked even by owner
        vm.startPrank(owner);
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(address(factory), address(lpLocker));

        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(address(taxRouter));

        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        lpLocker.setFactory(address(factory));

        vm.expectRevert(FeeRouter.InvalidMainToken.selector);
        feeRouter.setAndLockMainToken(attacker);
        vm.stopPrank();

        // Non-owner cannot call privileged admin setters
        vm.startPrank(attacker);
        vm.expectRevert();
        factory.setLaunchFeeOKB(0);

        vm.expectRevert();
        factory.setQuote(address(wokb), false, 18, 0, 0, 0);

        vm.expectRevert();
        feeRouter.setAndLockMainToken(attacker);

        // Permissionless treasury sweep reverts NothingToClaim when nothing is accrued
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFeesQuote(address(wokb));

        // Direct ETH send to FeeRouter reverts (OnlyWokb)
        (bool sent,) = address(feeRouter).call{value: 1 ether}("");
        assertFalse(sent, "FeeRouter must reject direct native transfers from non-WOKB");

        // Unauthorized caller cannot route fees
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFee{value: 1 ether}(attacker, attacker);

        // Unauthorized caller cannot lock LP positions
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        lpLocker.lockPosition(attacker, 1);

        // Unexpected ERC-721 sender rejected by LpLocker
        vm.expectRevert(LpLocker.UnexpectedNft.selector);
        lpLocker.onERC721Received(attacker, attacker, 1, "");
        vm.stopPrank();

        // Owner calling claimTreasuryFees when balance is zero reverts NothingToClaim (and can never redirect funds)
        vm.prank(owner);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();
    }

    function test_DirectLaunchFactoryInputValidationBoundaries() public {
        vm.startPrank(creator);

        // Empty name / symbol
        vm.expectRevert(DirectLaunchFactory.EmptyName.selector);
        factory.launch{value: 0.01 ether}("", "SYM", "", creator, 0, bytes32(0), 0);

        vm.expectRevert(DirectLaunchFactory.EmptyName.selector);
        factory.launch{value: 0.01 ether}("Name", "", "", creator, 0, bytes32(0), 0);

        // Name > 32 bytes
        vm.expectRevert(DirectLaunchFactory.NameTooLong.selector);
        factory.launch{value: 0.01 ether}(
            "123456789012345678901234567890123", "SYM", "", creator, 0, bytes32(0), 0
        );

        // Symbol > 12 bytes
        vm.expectRevert(DirectLaunchFactory.SymbolTooLong.selector);
        factory.launch{value: 0.01 ether}("Name", "1234567890123", "", creator, 0, bytes32(0), 0);

        // Extra tax > 500 bps
        vm.expectRevert(DirectLaunchFactory.TaxTooHigh.selector);
        factory.launchQuoted{value: 0.01 ether}("Name", "SYM", "", creator, 0, bytes32(0), 0, address(wokb), 501, 0);

        // Disallowed quote
        vm.expectRevert(DirectLaunchFactory.QuoteNotAllowed.selector);
        factory.launchQuoted{value: 0.01 ether}("Name", "SYM", "", creator, 0, bytes32(0), 0, address(0xDEAD), 0, 0);

        // Launch fee too low
        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooLow.selector);
        factory.launch{value: 0.009 ether}("Name", "SYM", "", creator, 0, bytes32(0), 0);

        // Unexpected extra msg.value on non-WOKB quote
        vm.stopPrank();
        MockQuoteERC20 usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        vm.prank(owner);
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.UnexpectedValue.selector);
        factory.launchQuoted{value: 0.02 ether}("Name", "SYM", "", creator, 0, bytes32(0), 0, address(usdc), 0, 0);
    }

    // -------------------------------------------------------------------------
    // 4. HolderDividendPool Precision, Dust Retention & Multi-Staker Solvency
    // -------------------------------------------------------------------------

    function test_HolderDividendPoolImplementationLockedAndDustConserved() public {
        // Implementation contract must reject direct initialize()
        address impl = divFactory.poolImplementation();
        vm.expectRevert(HolderDividendPool.AlreadyInitialized.selector);
        HolderDividendPool(payable(impl)).initialize(attacker, address(feeRouter), address(factory));

        // Deploy a real token + dividend pool
        vm.prank(creator);
        (address tok,,) = factory.launch{value: 0.01 ether}("DivToken", "DIV", "", creator, 0, bytes32("div"), 0);
        address poolAddr = divFactory.deployPool(tok);
        HolderDividendPool pool = HolderDividendPool(payable(poolAddr));

        // Re-initializing clone must revert
        vm.expectRevert(HolderDividendPool.AlreadyInitialized.selector);
        pool.initialize(tok, address(feeRouter), address(factory));

        // Give 3 stakers coprime token amounts summing to 1,000,000,000 ether (full supply boundary)
        uint256 sA = 333_333_333 ether + 1;
        uint256 sB = 333_333_333 ether + 3;
        uint256 sC = 333_333_333 ether + 5;
        deal(tok, stakerA, sA);
        deal(tok, stakerB, sB);
        deal(tok, stakerC, sC);

        vm.startPrank(stakerA);
        IERC20(tok).approve(poolAddr, sA);
        pool.stake(sA);
        // Same-block unstake must revert even for 1 wei
        vm.expectRevert(HolderDividendPool.SameBlockUnstake.selector);
        pool.unstake(1);
        vm.stopPrank();

        vm.startPrank(stakerB);
        IERC20(tok).approve(poolAddr, sB);
        pool.stake(sB);
        vm.stopPrank();

        vm.startPrank(stakerC);
        IERC20(tok).approve(poolAddr, sC);
        pool.stake(sC);
        vm.stopPrank();

        // Send 1 wei of native OKB — at ~1e27 totalStaked, perShare == 1 (1 * 1e27 / ~1e27 = 1 or 0)
        // Send 1 wei first, then 1 ether, verify zero underflow and exact solvency
        vm.deal(poolAddr, 1);
        pool.syncRewards();
        (, uint256 undist1, uint256 rec1,, uint256 accBal1) = pool.assetState(address(0));
        assertEq(rec1, 1);
        assertEq(accBal1, 1);
        assertLe(undist1, 1);

        vm.deal(poolAddr, address(poolAddr).balance + 1 ether);
        pool.syncRewards();

        vm.prank(stakerA);
        uint256 cA = pool.claim();
        vm.prank(stakerB);
        uint256 cB = pool.claim();
        vm.prank(stakerC);
        uint256 cC = pool.claim();

        uint256 totalPaid = cA + cB + cC;
        (,, uint256 totalRec, uint256 totalClaimed, uint256 accountedBal) = pool.assetState(address(0));
        assertEq(totalRec, 1 ether + 1);
        assertEq(totalClaimed, totalPaid);
        assertLe(totalPaid, totalRec, "pool must never overpay totalReceived");
        assertEq(accountedBal, totalRec - totalClaimed, "accountedBalance must equal totalReceived - totalClaimed");
        assertGe(poolAddr.balance, accountedBal, "native balance must always cover accountedBalance");
    }

    // -------------------------------------------------------------------------
    // 5. LaunchMath Single-Sided Range Alignment Across Decimals
    // -------------------------------------------------------------------------

    function exposeSingleSidedRange(uint256 startingMc, uint256 totalSupply, bool tokenIsToken0)
        external
        pure
        returns (int24, int24, uint160)
    {
        return LaunchMath.singleSidedRange(startingMc, totalSupply, tokenIsToken0);
    }

    function test_LaunchMathSingleSidedRangeAlignedAcrossDecimals() public pure {
        uint256 supply = 1_000_000_000 ether;
        uint256[3] memory mcs = [
            uint256(3_000e6), // 6-decimal USDC
            uint256(50_662_581_911), // 9-decimal xSOL
            uint256(32 ether) // 18-decimal WOKB
        ];

        for (uint256 i = 0; i < mcs.length; i++) {
            for (uint256 ord = 0; ord < 2; ord++) {
                bool tokenIsToken0 = (ord == 0);
                (int24 tl, int24 tu, uint160 sp) = LaunchMath.singleSidedRange(mcs[i], supply, tokenIsToken0);
                assertLt(tl, tu, "tickLower must be < tickUpper");
                assertEq(tl % 200, 0, "tickLower must align to TICK_SPACING");
                assertEq(tu % 200, 0, "tickUpper must align to TICK_SPACING");
                assertGt(sp, 0, "sqrtPriceX96 must be positive");
                if (tokenIsToken0) {
                    assertEq(tu, 887_200, "token0 range extends to MAX_USABLE_TICK");
                } else {
                    assertEq(tl, -887_200, "token1 range extends to MIN_USABLE_TICK");
                }
            }
        }

        // 8-decimal xBTC works when tokenIsToken0 == true
        (int24 xbtcTl, int24 xbtcTu, uint160 xbtcSp) = LaunchMath.singleSidedRange(6_197_703, supply, true);
        assertLt(xbtcTl, xbtcTu);
        assertEq(xbtcTl % 200, 0);
        assertEq(xbtcTu, 887_200);
        assertGt(xbtcSp, 0);
    }

    function exposeSqrtPriceX96FromAmounts(uint256 amount1, uint256 amount0) external pure returns (uint160) {
        return LaunchMath.sqrtPriceX96FromAmounts(amount1, amount0);
    }

    /// @notice Regression test for LaunchMath.sqrtPriceX96FromAmounts overflow fix:
    ///         All 3 xBTC presets must succeed with valid aligned ticks and sqrtPriceX96
    ///         in BOTH token orderings (token < xBTC and token > xBTC).
    function test_LaunchMathXbtcAllPresetsBothTokenOrders() public pure {
        uint256 supply = 1_000_000_000 ether;
        uint256[3] memory xbtcPresets = [uint256(6_197_703), uint256(19_367_821), uint256(38_735_643)];
        for (uint256 i = 0; i < xbtcPresets.length; i++) {
            for (uint256 ord = 0; ord < 2; ord++) {
                bool tokenIsToken0 = (ord == 0);
                (int24 tl, int24 tu, uint160 sp) = LaunchMath.singleSidedRange(xbtcPresets[i], supply, tokenIsToken0);
                assertLt(tl, tu, "tickLower must be < tickUpper");
                assertEq(tl % 200, 0, "tickLower must align to TICK_SPACING");
                assertEq(tu % 200, 0, "tickUpper must align to TICK_SPACING");
                assertGt(sp, 0, "sqrtPriceX96 must be positive");
                int24 initTick = LaunchMath.getTickAtSqrtRatio(sp);
                if (tokenIsToken0) {
                    assertEq(tu, 887_200, "token0 range extends to MAX_USABLE_TICK");
                    assertLt(initTick, tl, "token0 initTick must sit below tickLower");
                } else {
                    assertEq(tl, -887_200, "token1 range extends to MIN_USABLE_TICK");
                    assertGt(initTick, tu, "token1 initTick must sit above tickUpper");
                }
            }
        }
    }

    /// @notice Sweeps ALL 29 X Layer Mainnet 196 quote assets x 3 presets x 2 token orderings (174 configurations)
    ///         to guarantee LaunchMath.singleSidedRange never overflows and preserves tick monotonicity.
    function test_LaunchMathAll29QuotePresetsBothTokenOrders() public pure {
        uint256 supply = 1_000_000_000 ether;
        uint256[3][29] memory presets;
        presets[0] = [uint256(32000000000000000000), uint256(100000000000000000000), uint256(200000000000000000000)]; // OKB (18d)
        presets[1] = [uint256(3000000000), uint256(9375000000), uint256(18750000000)]; // USDC (6d)
        presets[2] = [uint256(20960769638453260288), uint256(65502405120166438400), uint256(131004810240332876800)]; // wNVDAx (18d)
        presets[3] = [uint256(7636165796207560704), uint256(23863018113148627200), uint256(47726036226297254400)]; // wTSLAx (18d)
        presets[4] = [uint256(19262118705261764608), uint256(60194120953943014400), uint256(120388241907886028800)]; // wSPCXx (18d)
        presets[5] = [uint256(8678584532928583680), uint256(27120576665401824000), uint256(54241153330803648000)]; // wAAPLx (18d)
        presets[6] = [uint256(4018587541908741120), uint256(12558086068464816000), uint256(25116172136929632000)]; // wSPYx (18d)
        presets[7] = [uint256(40252735666794307584), uint256(125789798958732211200), uint256(251579597917464422400)]; // wMSTRx (18d)
        presets[8] = [uint256(4086488433016739840), uint256(12770276353177312000), uint256(25540552706354624000)]; // wMETAx (18d)
        presets[9] = [uint256(10277744792957263872), uint256(32117952477991449600), uint256(64235904955982899200)]; // wGOOGLx (18d)
        presets[10] = [uint256(6421243921516512256), uint256(20066387254739100800), uint256(40132774509478201600)]; // wMSFTx (18d)
        presets[11] = [uint256(49949228686738137088), uint256(156091339646056678400), uint256(312182679292113356800)]; // wCRCLx (18d)
        presets[12] = [uint256(2999230153), uint256(9372594228), uint256(18745188456)]; // USDG (6d)
        presets[13] = [uint256(3002248911), uint256(9382027846), uint256(18764055693)]; // USDT0 (6d)
        presets[14] = [uint256(6197703), uint256(19367821), uint256(38735643)]; // xBTC (8d)
        presets[15] = [uint256(1923895085671386364), uint256(6012172142723082387), uint256(12024344285446164775)]; // xETH (18d)
        presets[16] = [uint256(50662581911), uint256(158320568471), uint256(316641136943)]; // xSOL (9d)
        presets[17] = [uint256(4410769502426843191), uint256(13783654695083884971), uint256(27567309390167769943)]; // wQQQx (18d)
        presets[18] = [uint256(168170484798429886591), uint256(525532764995093395596), uint256(1051065529990186791193)]; // wPOPMTx (18d)
        presets[19] = [uint256(977256328293058789238), uint256(3053926025915808716368), uint256(6107852051831617432737)]; // wXIAOx (18d)
        presets[20] = [uint256(134028242885924066220), uint256(418838259018512706937), uint256(837676518037025413875)]; // wGMEx (18d)
        presets[21] = [uint256(66558814371534696608), uint256(207996294911045926900), uint256(415992589822091853800)]; // wTCENTx (18d)
        presets[22] = [uint256(5099093043103264079), uint256(15934665759697700246), uint256(31869331519395400493)]; // wBRK.Bx (18d)
        presets[23] = [uint256(30950236329436835934), uint256(96719488529490112293), uint256(193438977058980224587)]; // wKOx (18d)
        presets[24] = [uint256(19070238001858288297), uint256(59594493755807150928), uint256(119188987511614301856)]; // wANTx (18d)
        presets[25] = [uint256(10163454805156971474), uint256(31760796266115535856), uint256(63521592532231071712)]; // wMCDx (18d)
        presets[26] = [uint256(336196280390109660427), uint256(1050613376219092688834), uint256(2101226752438185377668)]; // wMEITx (18d)
        presets[27] = [uint256(14293385629664254903), uint256(44666830092700796571), uint256(89333660185401593143)]; // wTTWOx (18d)
        presets[28] = [uint256(35944650205658342555), uint256(112327031892682320484), uint256(224654063785364640968)]; // wBABAx (18d)

        for (uint256 q = 0; q < 29; q++) {
            for (uint256 ord = 0; ord < 2; ord++) {
                bool tokenIsToken0 = (ord == 0);
                int24 prevEdge = tokenIsToken0 ? type(int24).min : type(int24).max;
                for (uint256 p = 0; p < 3; p++) {
                    (int24 tl, int24 tu, uint160 sp) = LaunchMath.singleSidedRange(presets[q][p], supply, tokenIsToken0);
                    assertLt(tl, tu, "tickLower < tickUpper");
                    assertEq(tl % 200, 0, "tickLower spacing");
                    assertEq(tu % 200, 0, "tickUpper spacing");
                    assertGt(sp, 0, "sqrtPriceX96 > 0");
                    if (tokenIsToken0) {
                        assertEq(tu, 887_200);
                        assertGe(tl, prevEdge, "higher MC must not decrease token0 tickLower");
                        prevEdge = tl;
                    } else {
                        assertEq(tl, -887_200);
                        assertLe(tu, prevEdge, "higher MC must not increase token1 tickUpper");
                        prevEdge = tu;
                    }
                }
            }
        }
    }

    /// @notice Fuzzes sqrtPriceX96FromAmounts across both Q192 (< 2^64) and Q128 (2^64..2^128) regimes
    ///         and verifies ratios >= 2^128 revert cleanly with BadAmount instead of arithmetic panic.
    function testFuzz_LaunchMathSqrtPriceX96OverflowSafe(uint128 rawAmount1, uint128 rawAmount0) public {
        uint256 amount1 = bound(uint256(rawAmount1), 1, type(uint128).max);
        uint256 amount0 = bound(uint256(rawAmount0), 1, type(uint128).max);

        // If amount1 * 2^192 < amount0, floor(sqrt) == 0 -> BadAmount
        if (amount1 / amount0 == 0 && amount0 > (1 << 192)) {
            vm.expectRevert(LaunchMath.BadAmount.selector);
            this.exposeSqrtPriceX96FromAmounts(amount1, amount0);
            return;
        }

        uint160 sp = LaunchMath.sqrtPriceX96FromAmounts(amount1, amount0);
        assertGt(sp, 0, "sqrtPriceX96 must be positive");

        // Also test Q128 regime explicitly by scaling amount1 into [2^64, 2^128) * amount0
        uint256 smallDenom = bound(uint256(rawAmount0), 1, 1e12);
        uint256 bigRatio = bound(uint256(rawAmount1), uint256(1) << 64, (uint256(1) << 128) - 1);
        uint256 highNum = smallDenom * bigRatio;
        uint160 spHigh = LaunchMath.sqrtPriceX96FromAmounts(highNum, smallDenom);
        assertGt(spHigh, uint160(uint256(1) << 127), "high ratio must produce high sqrtPriceX96");

        // Ratios >= 2^128 must cleanly revert with BadAmount (never arithmetic overflow)
        uint256 tooHighNum = smallDenom * (uint256(1) << 128);
        vm.expectRevert(LaunchMath.BadAmount.selector);
        this.exposeSqrtPriceX96FromAmounts(tooHighNum, smallDenom);
    }

    // -------------------------------------------------------------------------
    // 6. Contract Hardening Regression Tests
    // -------------------------------------------------------------------------

    function test_DirectLaunchFactorySetQuoteReEnableDoesNotPushDuplicate() public {
        MockQuoteERC20 q = new MockQuoteERC20("DupQuote", "DUP", 6);
        uint256 beforeCount = factory.allowedQuoteCount();

        vm.startPrank(owner);
        factory.setQuote(address(q), true, 6, 3_000e6, 9_000e6, 18_000e6);
        assertEq(factory.allowedQuoteCount(), beforeCount + 1);

        // Disabling with preset0 = 0 must NOT clear _everListedQuote
        factory.setQuote(address(q), false, 6, 0, 0, 0);
        // Re-enabling must NOT append a duplicate address to allowedQuotes[]
        factory.setQuote(address(q), true, 6, 3_000e6, 9_000e6, 18_000e6);
        assertEq(factory.allowedQuoteCount(), beforeCount + 1);
        vm.stopPrank();
    }

    function test_DirectLaunchFactoryInitializesPoolObservationCardinality() public {
        vm.prank(creator);
        (address tok,,) = factory.launch{value: 0.01 ether}("TwapToken", "TWAP", "", creator, 0, bytes32("twap"), 0);
        address pool = factory.getTokenInfo(tok).pool;
        (,,,, uint16 cardinalityNext,,) = IUniswapV3Pool(pool).slot0();
        assertGe(cardinalityNext, 16, "launched pool must expand observationCardinalityNext to >= 16");
    }

    function test_FeeRouterSetAndLockMainTokenRejectsNonWokbQuote() public {
        MockQuoteERC20 usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        vm.prank(owner);
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.startPrank(creator);
        (address usdcTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "UsdcMain", "UMAIN", "", creator, 0, bytes32("umain"), 0, address(usdc), 0, 0
        );
        (address wokbTok,,) =
            factory.launch{value: 0.01 ether}("OkbMain", "OMAIN", "", creator, 0, bytes32("omain"), 0);
        vm.stopPrank();

        vm.startPrank(owner);
        // Non-WOKB launch token must be rejected with QuoteMismatch
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.setAndLockMainToken(usdcTok);
        assertFalse(feeRouter.mainTokenLocked());

        // WOKB-quoted launch token locks cleanly
        feeRouter.setAndLockMainToken(wokbTok);
        assertTrue(feeRouter.mainTokenLocked());
        assertEq(feeRouter.mainToken(), wokbTok);
        vm.stopPrank();
    }

    function test_LpLockerRetryPendingTokenFeesDoesNotDoubleCountTotalCollected() public {
        vm.prank(creator);
        (address tok, uint256 posId,) =
            factory.launch{value: 0.01 ether}("RetryToken", "RTRY", "", creator, 0, bytes32("rtry"), 0);

        bool tokenIsToken0 = tok < address(wokb);
        uint128 feeAmt = 100_000 ether;
        deal(tok, address(positionManager), feeAmt);
        positionManager.accrueFees(posId, tokenIsToken0 ? feeAmt : 0, tokenIsToken0 ? 0 : feeAmt);

        // First collect: swapRouter has 0 WOKB so swap fails and fees park in pendingTokenFees
        uint256 routed1 = lpLocker.collectFees(posId);
        assertEq(routed1, 0);
        assertEq(lpLocker.pendingTokenFees(tok), feeAmt, "unswapped fees must park in pendingTokenFees");
        assertEq(lpLocker.totalTokenFeesCollected(), feeAmt, "totalTokenFeesCollected after first collect");
        assertEq(lpLocker.totalTokenFeesSwapped(), 0);

        // Fund swapRouter with WOKB and retry collectFees (0 newly accrued fees)
        vm.deal(address(this), 20 ether);
        wokb.deposit{value: 20 ether}();
        wokb.transfer(address(swapRouter), 20 ether);

        vm.prank(lpLocker.owner());
        uint256 routed2 = lpLocker.collectFees(posId, 1);
        assertGt(routed2, 0, "retry swap must succeed and route OKB");
        assertEq(lpLocker.pendingTokenFees(tok), 0, "pendingTokenFees must clear on retry");
        assertEq(
            lpLocker.totalTokenFeesCollected(),
            feeAmt,
            "totalTokenFeesCollected must NOT double-count retried pendingTokenFees"
        );
        assertEq(lpLocker.totalTokenFeesSwapped(), feeAmt, "totalTokenFeesSwapped must equal swapped amount");
    }
}
