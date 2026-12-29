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
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {ISwapRouter02} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @title PlatformFeeCaptureTest
/// @notice End-to-end verification of OKPad platform revenue capture (0.01 OKB launch fee,
///         10% treasury to 0x3679a78B588e75877017875Da74ea62ea966239A, 20% buyback-and-burn)
///         across standard, taxed, multi-quote, and dividend-enabled token paths, plus
///         regression proofs for fee-capture leak vectors.
contract PlatformFeeCaptureTest is Test {
    address internal constant PLATFORM_TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;
    uint256 internal constant LAUNCH_FEE = 0.01 ether;

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc; // 6 decimals
    MockQuoteERC20 internal xbtc; // 8 decimals
    MockQuoteERC20 internal xeth; // 18 decimals

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;

    address internal owner = address(this);
    address internal creator = address(0xC0FFEE);
    address internal trader = address(0xB0B);
    address internal keeper = address(0xBEEF);

    function setUp() public {
        vm.warp(1_700_000_000);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        xbtc = new MockQuoteERC20("OKX Wrapped BTC", "xBTC", 8);
        xeth = new MockQuoteERC20("OKX Wrapped ETH", "xETH", 18);

        feeRouter = new FeeRouter(owner, PLATFORM_TREASURY, address(wokb), address(swapRouter), address(v3Factory));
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
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        dividendFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        dividendFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(dividendFactory));

        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);
        factory.setQuote(address(xbtc), true, 8, 6_197_703, 19_367_821, 38_735_643);
        factory.setQuote(address(xeth), true, 18, 1.92 ether, 6.01 ether, 12.02 ether);

        vm.deal(creator, 100 ether);
        vm.deal(trader, 100 ether);
        vm.deal(keeper, 10 ether);
        vm.deal(address(wokb), 1_000 ether);

        // Seed swapRouter with quote liquidity for token -> quote fee swaps & sells
        wokb.deposit{value: 500 ether}();
        wokb.transfer(address(swapRouter), 500 ether);
        usdc.mint(address(swapRouter), 1_000_000e6);
        xbtc.mint(address(swapRouter), 1_000e8);
        xeth.mint(address(swapRouter), 1_000 ether);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    function _enableTwapMatchingMockRouter(address token, address quote) internal {
        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, quote, 10_000));
        // MockSwapRouter swaps token -> quote at 1 / 10_000 (amountOut = amountIn / 10_000).
        // Tick -92104 corresponds to price ~1e-4 when token < quote; +92104 when quote < token.
        int24 tick = token < quote ? int24(-92_104) : int24(92_104);
        pool.setTwap(tick);
    }

    function _accrueLpFees(uint256 posId, address token, address quote, uint128 quoteFee, uint128 tokenFee) internal {
        if (quoteFee > 0) {
            if (quote == address(wokb)) {
                wokb.deposit{value: quoteFee}();
                wokb.transfer(address(npm), quoteFee);
            } else {
                MockQuoteERC20(quote).mint(address(npm), quoteFee);
            }
        }
        bool tokenIs0 = token < quote;
        if (tokenIs0) {
            npm.accrueFees(posId, tokenFee, quoteFee);
        } else {
            npm.accrueFees(posId, quoteFee, tokenFee);
        }
    }

    // -------------------------------------------------------------------------
    // 1. Launch Fee Capture (Direct Push to PLATFORM_TREASURY)
    // -------------------------------------------------------------------------

    function test_LaunchFeeDirectToTreasury_WokbAndAllQuoteTypes() public {
        uint256 beforeBal = PLATFORM_TREASURY.balance;

        // WOKB launch
        vm.prank(creator);
        factory.launch{value: LAUNCH_FEE}("WOKB Tok", "WTOK", "ipfs://1", creator, 0, bytes32(uint256(1)), 0);
        assertEq(PLATFORM_TREASURY.balance - beforeBal, LAUNCH_FEE, "WOKB launch fee must push directly to treasury");

        // 6-dec USDC launch
        vm.prank(creator);
        factory.launchQuoted{value: LAUNCH_FEE}(
            "USDC Tok", "UTOK", "ipfs://2", creator, 0, bytes32(uint256(2)), 0, address(usdc), 0, 0
        );
        assertEq(PLATFORM_TREASURY.balance - beforeBal, 2 * LAUNCH_FEE, "USDC launch fee must push directly to treasury");

        // 8-dec xBTC launch
        vm.prank(creator);
        factory.launchQuoted{value: LAUNCH_FEE}(
            "xBTC Tok", "BTOK", "ipfs://3", creator, 0, bytes32(uint256(3)), 0, address(xbtc), 250, 0
        );
        assertEq(PLATFORM_TREASURY.balance - beforeBal, 3 * LAUNCH_FEE, "xBTC launch fee must push directly to treasury");

        // 18-dec xETH dividend launch
        vm.prank(creator);
        factory.launchQuoted{value: LAUNCH_FEE}(
            "xETH Div", "EDIV", "ipfs://4", address(dividendFactory), 0, bytes32(uint256(4)), 0, address(xeth), 500, 0
        );
        assertEq(
            PLATFORM_TREASURY.balance - beforeBal,
            4 * LAUNCH_FEE,
            "Dividend launch fee must push directly to treasury"
        );
    }

    // -------------------------------------------------------------------------
    // 2. Standard Path — WOKB LP Fees (Quote-Side + Token-Side)
    // -------------------------------------------------------------------------

    function test_StandardPath_WokbLpFees_ExactTreasuryAndBuyback() public {
        vm.prank(creator);
        (address token, uint256 posId,) =
            factory.launch{value: LAUNCH_FEE}("Std WOKB", "STDW", "ipfs://std", creator, 0, bytes32(uint256(10)), 0);
        _enableTwapMatchingMockRouter(token, address(wokb));

        // 1.5 WOKB quote fees + 5,000 tokens (swaps to 0.5 WOKB at 1/10_000) = 2.0 OKB total routed
        uint128 quoteFee = 1.5 ether;
        uint128 tokenFee = 5_000 ether;
        _accrueLpFees(posId, token, address(wokb), quoteFee, tokenFee);

        vm.prank(keeper);
        uint256 routedOkb = locker.collectFeesForToken(token);
        assertEq(routedOkb, 2 ether, "total routed OKB should equal quoteFee + swapped tokenFee");

        uint256 expectedTreasury = (2 ether * 1000) / 10_000; // 0.2 OKB
        uint256 expectedBuyback = (2 ether * 2000) / 10_000; // 0.4 OKB
        uint256 expectedCreator = 2 ether - expectedTreasury - expectedBuyback; // 1.4 OKB

        assertEq(feeRouter.treasuryFees(), expectedTreasury, "exact 10% treasury");
        assertEq(feeRouter.pendingBuybackOKB(), expectedBuyback, "exact 20% buyback");
        assertEq(feeRouter.creatorFees(creator), expectedCreator, "exact 70% creator");
        assertEq(locker.pendingTokenFees(token), 0, "no parked token fees");

        // Keeper (any caller) can sweep treasury fees; funds go strictly to immutable PLATFORM_TREASURY
        uint256 keeperBefore = keeper.balance;
        uint256 treasuryBefore = PLATFORM_TREASURY.balance;
        vm.prank(keeper);
        feeRouter.claimTreasuryFees();
        assertEq(keeper.balance, keeperBefore, "caller must receive nothing");
        assertEq(PLATFORM_TREASURY.balance - treasuryBefore, expectedTreasury, "treasury received exact 10%");
        assertEq(feeRouter.treasuryFees(), 0);

        // Second sweep reverts NothingToClaim
        vm.prank(PLATFORM_TREASURY);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();
    }

    // -------------------------------------------------------------------------
    // 3. Standard Path — Multi-Quote ERC-20 LP Fees (6-dec, 8-dec, 18-dec)
    // -------------------------------------------------------------------------

    function test_StandardPath_MultiQuoteLpFees_ExactTreasuryAndBuyback() public {
        address[3] memory quotes = [address(usdc), address(xbtc), address(xeth)];
        uint128[3] memory quoteFees = [uint128(1_000e6), uint128(1e8), uint128(10 ether)];

        for (uint256 i = 0; i < quotes.length; i++) {
            address q = quotes[i];
            vm.prank(creator);
            (address token, uint256 posId,) = factory.launchQuoted{value: LAUNCH_FEE}(
                "Quote Std", "QSTD", "ipfs://qstd", creator, 0, bytes32(uint256(20 + i)), 0, q, 0, 0
            );
            _accrueLpFees(posId, token, q, quoteFees[i], 0);

            vm.prank(keeper);
            locker.collectFeesForToken(token);

            uint256 expectedTreasury = (uint256(quoteFees[i]) * 1000) / 10_000;
            uint256 expectedBuyback = (uint256(quoteFees[i]) * 2000) / 10_000;
            uint256 expectedCreator = uint256(quoteFees[i]) - expectedTreasury - expectedBuyback;

            assertEq(feeRouter.treasuryFeesQuote(q), expectedTreasury, "exact 10% quote treasury");
            assertEq(feeRouter.pendingBuybackQuote(q), expectedBuyback, "exact 20% quote buyback");
            assertEq(feeRouter.creatorFeesQuote(creator, q), expectedCreator, "exact 70% quote creator");

            // Keeper (any caller) can sweep ERC-20 quote treasury fees strictly to PLATFORM_TREASURY
            uint256 keeperBalBefore = IERC20(q).balanceOf(keeper);
            uint256 beforeBal = IERC20(q).balanceOf(PLATFORM_TREASURY);
            vm.prank(keeper);
            feeRouter.claimTreasuryFeesQuote(q);
            assertEq(IERC20(q).balanceOf(keeper), keeperBalBefore, "caller must receive no quote tokens");
            assertEq(IERC20(q).balanceOf(PLATFORM_TREASURY) - beforeBal, expectedTreasury);
            assertEq(feeRouter.treasuryFeesQuote(q), 0);

            // Empty follow-up sweep reverts NothingToClaim
            vm.prank(PLATFORM_TREASURY);
            vm.expectRevert(FeeRouter.NothingToClaim.selector);
            feeRouter.claimTreasuryFeesQuote(q);
        }
    }

    // -------------------------------------------------------------------------
    // 4. Taxed Path — Extra Tax (5% = 500 bps) + LP Fees (WOKB & USDC)
    // -------------------------------------------------------------------------

    function test_TaxedPath_WokbBuyAndSell_ExactTreasuryAndBuyback() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: LAUNCH_FEE}(
            "Tax WOKB", "TAXW", "ipfs://taxw", creator, 0, bytes32(uint256(30)), 0, address(wokb), 500, 0
        );
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
        _enableTwapMatchingMockRouter(token, address(wokb));

        // 1) Taxed buy of 10 OKB -> 5% tax = 0.5 OKB routed immediately to FeeRouter
        vm.prank(trader);
        uint256 tokensBought = taxRouter.buyWithOkb{value: 10 ether}(token, 1);
        uint256 buyTax = (10 ether * 500) / 10_000; // 0.5 OKB
        assertEq(feeRouter.treasuryFees(), (buyTax * 1000) / 10_000, "10% of buy tax to treasury");
        assertEq(feeRouter.pendingBuybackOKB(), (buyTax * 2000) / 10_000, "20% of buy tax to buyback");

        // 2) Taxed sell of all bought tokens -> rawOut = tokensBought / 10_000 = 9.5 OKB -> 5% tax = 0.475 OKB
        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), tokensBought);
        taxRouter.sellForQuote(token, tokensBought, 1);
        vm.stopPrank();

        uint256 expectedRawOut = tokensBought / 10_000; // 9.5 OKB
        uint256 sellTax = (expectedRawOut * 500) / 10_000; // 0.475 OKB
        uint256 totalTax = buyTax + sellTax; // 0.975 OKB

        // 3) Also collect simulated 1% V3 LP fees (0.1 OKB quote + 1,000 tokens = 0.2 OKB total)
        _accrueLpFees(posId, token, address(wokb), 0.1 ether, 1_000 ether);
        locker.collectFeesForToken(token);

        uint256 expectedTotalTreasury =
            (buyTax * 1000) / 10_000 + (sellTax * 1000) / 10_000 + (0.2 ether * 1000) / 10_000;
        uint256 expectedTotalBuyback =
            (buyTax * 2000) / 10_000 + (sellTax * 2000) / 10_000 + (0.2 ether * 2000) / 10_000;

        assertEq(totalTax, 0.975 ether);
        assertEq(feeRouter.treasuryFees(), expectedTotalTreasury, "exact 10% across buy tax + sell tax + LP fees");
        assertEq(feeRouter.pendingBuybackOKB(), expectedTotalBuyback, "exact 20% across buy tax + sell tax + LP fees");

        uint256 treasuryBefore = PLATFORM_TREASURY.balance;
        vm.prank(PLATFORM_TREASURY);
        feeRouter.claimTreasuryFees();
        assertEq(PLATFORM_TREASURY.balance - treasuryBefore, expectedTotalTreasury);
    }

    function test_TaxedPath_UsdcQuoteBuyAndSell_ExactTreasuryAndBuyback() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: LAUNCH_FEE}(
            "Tax USDC", "TAXU", "ipfs://taxu", creator, 0, bytes32(uint256(31)), 0, address(usdc), 500, 0
        );
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);

        // Mint USDC to trader; note MockSwapRouter divides non-WOKB tokenIn by 10_000
        uint256 buyAmount = 10_000e6; // 10,000 USDC
        usdc.mint(trader, buyAmount);

        vm.startPrank(trader);
        usdc.approve(address(taxRouter), buyAmount);
        uint256 tokensOut = taxRouter.buyWithQuote(token, buyAmount, 1);
        vm.stopPrank();

        uint256 buyTax = (buyAmount * 500) / 10_000; // 500 USDC
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), (buyTax * 1000) / 10_000, "10% of USDC buy tax");
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)), (buyTax * 2000) / 10_000, "20% of USDC buy tax");

        // Also accrue 100 USDC LP fee and collect
        _accrueLpFees(posId, token, address(usdc), 100e6, 0);
        locker.collectFeesForToken(token);
        assertGt(tokensOut, 0);

        uint256 expectedTreasury = (buyTax * 1000) / 10_000 + (100e6 * 1000) / 10_000; // 50 + 10 = 60 USDC
        uint256 expectedBuyback = (buyTax * 2000) / 10_000 + (100e6 * 2000) / 10_000; // 100 + 20 = 120 USDC
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), expectedTreasury);
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)), expectedBuyback);

        uint256 beforeUsdc = usdc.balanceOf(PLATFORM_TREASURY);
        vm.prank(PLATFORM_TREASURY);
        feeRouter.claimTreasuryFeesQuote(address(usdc));
        assertEq(usdc.balanceOf(PLATFORM_TREASURY) - beforeUsdc, expectedTreasury);
    }

    // -------------------------------------------------------------------------
    // 5. Dividend Path — WOKB & Taxed USDC Dividend Tokens
    // -------------------------------------------------------------------------

    function test_DividendPath_WokbAndTaxedUsdc_ExactTreasuryAndBuyback() public {
        // A) WOKB dividend token (feeRecipient == dividendFactory -> deploys deterministic pool)
        vm.prank(creator);
        (address wokbToken, uint256 wokbPosId,) = factory.launch{value: LAUNCH_FEE}(
            "Div WOKB", "DIVW", "ipfs://divw", address(dividendFactory), 0, bytes32(uint256(40)), 0
        );
        address wokbDivPool = factory.feeRecipientOf(wokbToken);
        assertEq(wokbDivPool, dividendFactory.poolOf(wokbToken), "feeRecipient must be HolderDividendPool");
        _enableTwapMatchingMockRouter(wokbToken, address(wokb));

        // Accrue 1.0 WOKB LP fees; syncRewards atomically collects from LpLocker and pulls 70% from FeeRouter
        _accrueLpFees(wokbPosId, wokbToken, address(wokb), 1 ether, 0);
        HolderDividendPool(payable(wokbDivPool)).syncRewards();

        // Dividend pool must receive ONLY the 70% creator share; 10% treasury & 20% buyback stay intact
        assertEq(wokbDivPool.balance, 0.7 ether, "dividend pool gets exact 70%");
        assertEq(feeRouter.treasuryFees(), 0.1 ether, "treasury keeps exact 10% on dividend token");
        assertEq(feeRouter.pendingBuybackOKB(), 0.2 ether, "buyback keeps exact 20% on dividend token");

        uint256 treasuryBefore = PLATFORM_TREASURY.balance;
        vm.prank(PLATFORM_TREASURY);
        feeRouter.claimTreasuryFees();
        assertEq(PLATFORM_TREASURY.balance - treasuryBefore, 0.1 ether);

        // B) Taxed USDC dividend token (5% extra tax + LP fees)
        vm.prank(creator);
        (address usdcToken, uint256 usdcPosId,) = factory.launchQuoted{value: LAUNCH_FEE}(
            "Div USDC", "DIVU", "ipfs://divu", address(dividendFactory), 0, bytes32(uint256(41)), 0, address(usdc), 500, 0
        );
        address usdcDivPool = factory.feeRecipientOf(usdcToken);
        npm.seedRouter(usdcToken, address(swapRouter), 200_000_000 ether);

        // Taxed buy: 2,000 USDC -> 5% tax = 100 USDC
        usdc.mint(trader, 2_000e6);
        vm.startPrank(trader);
        usdc.approve(address(taxRouter), 2_000e6);
        taxRouter.buyWithQuote(usdcToken, 2_000e6, 1);
        vm.stopPrank();

        // LP fee: 100 USDC; syncRewards atomically collects from LpLocker and pulls 70% from FeeRouter
        _accrueLpFees(usdcPosId, usdcToken, address(usdc), 100e6, 0);
        HolderDividendPool(payable(usdcDivPool)).syncRewards();

        // Total fees = 200 USDC -> 140 USDC dividend pool, 20 USDC treasury, 40 USDC buyback
        assertEq(usdc.balanceOf(usdcDivPool), 140e6, "dividend pool gets 70% of both LP fee and extra tax");
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), 20e6, "treasury gets 10% of both LP fee and extra tax");
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)), 40e6, "buyback gets 20% of both LP fee and extra tax");

        uint256 treasuryUsdcBefore = usdc.balanceOf(PLATFORM_TREASURY);
        vm.prank(PLATFORM_TREASURY);
        feeRouter.claimTreasuryFeesQuote(address(usdc));
        assertEq(usdc.balanceOf(PLATFORM_TREASURY) - treasuryUsdcBefore, 20e6);
    }

    // -------------------------------------------------------------------------
    // 6. Leak Proofs — PendingTokenFees / TWAP Guard, Tax Bypass, Buyback Lock
    // -------------------------------------------------------------------------

    function test_Leak_PendingTokenFees_ParkedWhenTwapUnavailableAndGatedToAuthorizedCollector() public {
        vm.prank(creator);
        (address token, uint256 posId,) =
            factory.launch{value: LAUNCH_FEE}("Park Tok", "PARK", "ipfs://park", creator, 0, bytes32(uint256(50)), 0);

        // Pool is < 60s old (TWAP unavailable). Accrue 10,000 token-side LP fees (worth 1 OKB).
        _accrueLpFees(posId, token, address(wokb), 0, 10_000 ether);

        vm.prank(keeper);
        uint256 routed = locker.collectFeesForToken(token);
        assertEq(routed, 0, "no OKB routed when TWAP unavailable");
        assertEq(locker.pendingTokenFees(token), 10_000 ether, "100% of token fees parked in pendingTokenFees");
        assertEq(feeRouter.treasuryFees(), 0, "treasury receives 0 while token fees remain parked");
        assertEq(feeRouter.pendingBuybackOKB(), 0, "buyback receives 0 while token fees remain parked");

        // Unrelated keeper cannot unstick parked fees via swapPendingTokenFees
        vm.prank(keeper);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 5_000 ether, 0.4 ether);

        // Even creator reverts TwapUnavailable while pool < 60s old
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 5_000 ether, 0.4 ether);

        // Once TWAP is available (or owner swaps), chunked swap routes exact 10% treasury / 20% buyback
        _enableTwapMatchingMockRouter(token, address(wokb));
        vm.prank(owner);
        uint256 quoteOut = locker.swapPendingTokenFees(token, 10_000 ether, 0.95 ether);
        assertEq(quoteOut, 1 ether);
        assertEq(locker.pendingTokenFees(token), 0);
        assertEq(feeRouter.treasuryFees(), 0.1 ether);
        assertEq(feeRouter.pendingBuybackOKB(), 0.2 ether);
    }

    function test_Leak_TaxBypass_DirectSwapAndFactoryInitialBuyPayZeroExtraTax() public {
        // Launch 5% taxed WOKB token WITH a 1 OKB initial buy via DirectLaunchFactory.
        // Mock swapRouter output for the in-launch buy (since MockPositionManager holds 100% of supply until seeded).
        vm.mockCall(
            address(swapRouter),
            abi.encodeWithSelector(ISwapRouter02.exactInputSingle.selector),
            abi.encode(uint256(10_000 ether))
        );
        vm.prank(creator);
        (address token,, uint256 initTokensOut) = factory.launchQuoted{value: LAUNCH_FEE + 1 ether}(
            "Bypass Tok", "BYP", "ipfs://byp", creator, 0, bytes32(uint256(51)), 1, address(wokb), 500, 0
        );
        vm.clearMockedCalls();
        assertEq(initTokensOut, 10_000 ether, "initial buy succeeded");
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);

        // Leak 1: Factory initial buy does NOT route extraTaxBps (5%) to FeeRouter
        assertEq(feeRouter.treasuryFees(), 0, "factory initial buy bypasses extraTaxBps");
        assertEq(feeRouter.pendingBuybackOKB(), 0, "factory initial buy bypasses extraTaxBps");

        // Leak 2: Direct SwapRouter02 trade bypasses TaxRouter (0 extra tax routed to FeeRouter)
        vm.startPrank(trader);
        wokb.deposit{value: 2 ether}();
        wokb.approve(address(swapRouter), 2 ether);
        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: address(wokb),
                tokenOut: token,
                fee: 10_000,
                recipient: trader,
                amountIn: 2 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        assertEq(feeRouter.treasuryFees(), 0, "direct V3 swap bypasses extraTaxBps");
        assertEq(feeRouter.pendingBuybackOKB(), 0, "direct V3 swap bypasses extraTaxBps");
    }

    function test_Leak_PendingTokenFees_TwapSlippageExceeds5PctParksFees() public {
        vm.prank(creator);
        (address token, uint256 posId,) =
            factory.launch{value: LAUNCH_FEE}("Slip Tok", "SLIP", "ipfs://slip", creator, 0, bytes32(uint256(52)), 0);

        // Set TWAP 10x higher than MockSwapRouter execution rate -> >5% slippage against TWAP floor
        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));
        int24 highTwapTick = token < address(wokb) ? int24(-69_078) : int24(69_078);
        pool.setTwap(highTwapTick);

        // Accrue 0.5 WOKB quote fee + 10,000 token-side fee
        _accrueLpFees(posId, token, address(wokb), 0.5 ether, 10_000 ether);

        vm.prank(keeper);
        uint256 routed = locker.collectFeesForToken(token);
        // Only quote-side 0.5 OKB is routed; token-side 10,000 tokens are parked in pendingTokenFees
        assertEq(routed, 0.5 ether, "only quote-side fee routed when token-side swap breaches 5% TWAP");
        assertEq(locker.pendingTokenFees(token), 10_000 ether, "token-side fee parked");
        assertEq(feeRouter.treasuryFees(), 0.05 ether, "treasury only gets 10% of quote-side fee");
        assertEq(feeRouter.pendingBuybackOKB(), 0.1 ether, "buyback only gets 20% of quote-side fee");
    }

    function test_BuybackCaptureAndBurn_LockedUntilMainTokenSet() public {
        vm.prank(creator);
        (address mainTok, uint256 posId,) =
            factory.launch{value: LAUNCH_FEE}("OKPad Main", "OKPAD", "ipfs://main", creator, 0, bytes32(uint256(60)), 0);
        npm.seedRouter(mainTok, address(swapRouter), 200_000_000 ether);

        _accrueLpFees(posId, mainTok, address(wokb), 5 ether, 0);
        locker.collectFeesForToken(mainTok);
        assertEq(feeRouter.pendingBuybackOKB(), 1 ether, "20% of 5 OKB = 1 OKB pending buyback");

        // Cannot execute buyback before mainTokenLocked
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();

        // Lock main token: TWAP-guarded pokeBuyback still reverts until pool oracle has >= 5m history
        feeRouter.setAndLockMainToken(mainTok);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.TwapUnavailable.selector);
        feeRouter.pokeBuyback();

        // Seed mock pool TWAP and matching spot price for MockSwapRouter's 1 OKB = 10,000 token rate
        MockV3Pool mainPool = MockV3Pool(v3Factory.getPool(mainTok, address(wokb), 10_000));
        int24 mockTick = mainTok < address(wokb) ? int24(-92_104) : int24(92_104);
        mainPool.setTwap(mockTick);
        mainPool.setSqrtPriceX96(LaunchMath.getSqrtRatioAtTick(mockTick));

        uint256 supplyBefore = LaunchpadToken(mainTok).totalSupply();
        uint256 keeperBefore = keeper.balance;
        vm.prank(keeper);
        (uint256 okbSpent, uint256 burned, uint256 callerReward) = feeRouter.pokeBuyback();

        assertGt(okbSpent, 0, "positive OKB clip spent");
        assertGt(burned, 0, "main tokens bought and burned");
        assertLe(callerReward, feeRouter.buybackCallerReward(), "caller reward bounded");
        assertEq(keeper.balance, keeperBefore + callerReward, "keeper receives caller reward");
        assertEq(LaunchpadToken(mainTok).totalSupply(), supplyBefore, "fixed 1B supply preserved on 0xdead burn");
        assertEq(LaunchpadToken(mainTok).balanceOf(feeRouter.BURN_ADDRESS()), burned, "burned tokens sent to 0xdead");
        assertEq(feeRouter.pendingBuybackOKB(), 1 ether - okbSpent - callerReward, "exact reserve accounting");
        assertEq(feeRouter.totalOkbSpentOnBuybacks(), okbSpent);
        assertEq(feeRouter.totalMainTokenBurned(), burned);
    }

    // -------------------------------------------------------------------------
    // Permissionless Treasury Sweep — Any Caller Can Trigger, Only Treasury Paid
    // -------------------------------------------------------------------------

    function test_TreasurySweep_PermissionlessNativeAndQuote_OnlyTreasuryReceivesFunds() public {
        address randomStranger = makeAddr("randomStranger");
        assertEq(feeRouter.platformTreasury(), PLATFORM_TREASURY, "platformTreasury immutable target");

        // 1) Native OKB fees: random stranger sweeps -> funds go only to PLATFORM_TREASURY
        vm.prank(creator);
        (address nativeToken, uint256 nativePosId,) = factory.launch{value: LAUNCH_FEE}(
            "Sweep OKB", "SWOKB", "ipfs://swokb", creator, 0, bytes32("sweep-okb"), 0
        );
        _accrueLpFees(nativePosId, nativeToken, address(wokb), 4 ether, 0);
        vm.prank(keeper);
        locker.collectFeesForToken(nativeToken);

        uint256 expectedOkb = (4 ether * 1000) / 10_000;
        uint256 strangerOkbBefore = randomStranger.balance;
        uint256 ownerOkbBefore = owner.balance;
        uint256 treasuryOkbBefore = PLATFORM_TREASURY.balance;

        vm.expectEmit(true, false, false, true, address(feeRouter));
        emit FeeRouter.TreasuryFeesClaimed(PLATFORM_TREASURY, expectedOkb);
        vm.prank(randomStranger);
        feeRouter.claimTreasuryFees();

        assertEq(randomStranger.balance, strangerOkbBefore, "stranger gets 0 OKB");
        assertEq(owner.balance, ownerOkbBefore, "owner gets 0 OKB");
        assertEq(PLATFORM_TREASURY.balance - treasuryOkbBefore, expectedOkb, "treasury gets exact 10% OKB");
        assertEq(feeRouter.treasuryFees(), 0);

        // 2) Owner sweeping native OKB also pays strictly PLATFORM_TREASURY (never owner)
        _accrueLpFees(nativePosId, nativeToken, address(wokb), 1 ether, 0);
        vm.prank(keeper);
        locker.collectFeesForToken(nativeToken);
        uint256 expectedOkb2 = (1 ether * 1000) / 10_000;
        uint256 ownerBeforeSecondSweep = owner.balance;
        treasuryOkbBefore = PLATFORM_TREASURY.balance;
        vm.prank(owner);
        feeRouter.claimTreasuryFees();
        assertEq(owner.balance, ownerBeforeSecondSweep, "owner gets 0 OKB on sweep");
        assertEq(PLATFORM_TREASURY.balance - treasuryOkbBefore, expectedOkb2, "treasury gets 100% of owner-triggered sweep");

        // 3) ERC-20 quote fees (USDC): random stranger sweeps -> funds go only to PLATFORM_TREASURY
        vm.prank(creator);
        (address usdcToken, uint256 usdcPosId,) = factory.launchQuoted{value: LAUNCH_FEE}(
            "Sweep USDC", "SWUSDC", "ipfs://swusdc", creator, 0, bytes32("sweep-usdc"), 0, address(usdc), 0, 0
        );
        _accrueLpFees(usdcPosId, usdcToken, address(usdc), 2_500e6, 0);
        vm.prank(keeper);
        locker.collectFeesForToken(usdcToken);

        uint256 expectedUsdc = (2_500e6 * 1000) / 10_000;
        uint256 strangerUsdcBefore = usdc.balanceOf(randomStranger);
        uint256 treasuryUsdcBefore = usdc.balanceOf(PLATFORM_TREASURY);

        vm.expectEmit(true, true, false, true, address(feeRouter));
        emit FeeRouter.TreasuryQuoteFeesClaimed(PLATFORM_TREASURY, address(usdc), expectedUsdc);
        vm.prank(randomStranger);
        feeRouter.claimTreasuryFeesQuote(address(usdc));

        assertEq(usdc.balanceOf(randomStranger), strangerUsdcBefore, "stranger gets 0 USDC");
        assertEq(usdc.balanceOf(PLATFORM_TREASURY) - treasuryUsdcBefore, expectedUsdc, "treasury gets exact 10% USDC");
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), 0);
    }
}
