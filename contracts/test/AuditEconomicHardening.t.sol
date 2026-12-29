// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, stdError} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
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
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(lpLocker),
            address(positionManager),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        );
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

        // Non-treasury (including owner/attacker) cannot claim treasury fees
        vm.expectRevert(FeeRouter.OnlyTreasury.selector);
        feeRouter.claimTreasuryFees();

        vm.expectRevert(FeeRouter.OnlyTreasury.selector);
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

        // Owner also cannot claim treasury fees
        vm.prank(owner);
        vm.expectRevert(FeeRouter.OnlyTreasury.selector);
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

    /// @notice Confirmed V1.1 audit finding: LaunchMath.sqrtPriceX96FromAmounts overflows uint256
    ///         when tokenIsToken0 == false and totalSupply / startingMc >= 2^64 (all 3 xBTC presets).
    function test_AuditConfirmedBug_LaunchMathXbtcOverflowWhenTokenIsToken1() public {
        uint256 supply = 1_000_000_000 ether;
        uint256[3] memory xbtcPresets = [uint256(6_197_703), uint256(19_367_821), uint256(38_735_643)];
        for (uint256 i = 0; i < xbtcPresets.length; i++) {
            vm.expectRevert(stdError.arithmeticError);
            this.exposeSingleSidedRange(xbtcPresets[i], supply, false);
        }
    }

    // -------------------------------------------------------------------------
    // 6. Reproducible Evidence for Non-Critical V1.1 Audit Observations
    // -------------------------------------------------------------------------

    function test_AuditObservation_DirectLaunchFactorySetQuoteReEnablePushesDuplicate() public {
        MockQuoteERC20 q = new MockQuoteERC20("DupQuote", "DUP", 6);
        uint256 beforeCount = factory.allowedQuoteCount();

        vm.startPrank(owner);
        factory.setQuote(address(q), true, 6, 3_000e6, 9_000e6, 18_000e6);
        assertEq(factory.allowedQuoteCount(), beforeCount + 1);

        // Disabling with preset0 = 0 clears the heuristic used by _setQuote()
        factory.setQuote(address(q), false, 6, 0, 0, 0);
        // Re-enabling appends a duplicate address to allowedQuotes[]
        factory.setQuote(address(q), true, 6, 3_000e6, 9_000e6, 18_000e6);
        assertEq(factory.allowedQuoteCount(), beforeCount + 2);
        vm.stopPrank();
    }
}
