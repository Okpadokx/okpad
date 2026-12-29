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
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Non-fork regression suite adapting internal review attack scenarios (V1.2->V1.3->V1.4) for fast CI execution.
contract V1_4InternalReviewRegressionsTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal executor = address(0xE1EC);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal otherCreator = address(0xB0B);
    address internal attacker = address(0xBAD);
    address internal staker = address(0x57A4);

    function setUp() public {
        vm.warp(10_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        quote = new MockQuoteERC20("USD Coin", "USDC", 6);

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
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 20 ether);
        vm.deal(otherCreator, 20 ether);
        vm.deal(attacker, 20 ether);
        vm.deal(staker, 20 ether);
        vm.deal(owner, 20 ether);
        vm.deal(address(this), 100 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _accrueTokenFees(address token, uint256 posId, address quoteAsset, uint128 tokenFees) internal {
        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, tokenFees, 0);
        } else {
            npm.accrueFees(posId, 0, tokenFees);
        }
        if (quoteAsset == address(wokb)) {
            wokb.deposit{value: 50 ether}();
            wokb.transfer(address(swapRouter), 50 ether);
        } else {
            quote.mint(address(swapRouter), 500_000e6);
        }
    }

    /// @notice M-1 (V1.3->V1.4): On a HolderDividendPool token where creator has 0% fee share, creator cannot dump
    ///         price and force parked token fees to sell cheap via swapPendingTokenFees(token, amt, 1).
    function test_Review_M1_CreatorCannotBypassTwapOnDividendToken() public {
        // Atomic dividend launch: feeRecipient == divFactory deploys HolderDividendPool atomically
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivToken", "DIV", "ipfs://div", address(divFactory), 0, bytes32("div-m1"), 0, address(wokb), 0, 0
        );
        address divPool = divFactory.poolOf(token);
        assertTrue(divPool != address(0), "dividend pool attached");
        assertEq(factory.feeRecipientOf(token), divPool, "feeRecipient is dividend pool");

        // Outsider/attacker cannot collect LP fees early on a dividend token
        _accrueTokenFees(token, posId, address(wokb), 100_000 ether);
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFees(posId);

        // Dividend pool collects and parks 100_000 tokens of fees (TWAP unavailable on fresh mock pool)
        vm.prank(divPool);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), 100_000 ether);

        // Simulate depressed spot (MockSwapRouter = 1e-4 OKB/token) vs higher pre-dump TWAP (2e-4 OKB/token)
        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));
        int24 preDumpTick = token < address(wokb) ? int24(-85_172) : int24(85_172);
        pool.setTwapWithAge(preDumpTick, 180);

        // Unrelated attacker cannot call swapPendingTokenFees on a dividend token
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 100_000 ether, 1);

        // V1.6: Creator may clear parked fees on a dividend token, but MUST obey TWAP floor -> reverts Slippage at depressed spot
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 100_000 ether, 1);

        // Even the dividend pool itself cannot bypass TWAP at depressed price (full or chunked) -> MUST revert Slippage
        vm.prank(divPool);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 100_000 ether, 1);

        vm.prank(divPool);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 1_000 ether, 1);

        // Once price recovers to fair TWAP (1e-4 OKB/token), chunked recovery by divPool succeeds and routes 70% to dividend pool
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 180);

        uint256 divFeesBefore = feeRouter.creatorFees(divPool);
        vm.prank(divPool);
        uint256 out1 = locker.swapPendingTokenFees(token, 50_000 ether, 1);
        assertEq(out1, 5 ether);
        assertEq(locker.pendingTokenFees(token), 50_000 ether);
        assertEq(feeRouter.creatorFees(divPool) - divFeesBefore, 3.5 ether, "70% routed to dividend pool");
    }

    /// @notice V1.4: Under-60s / short-history pool cannot be exploited via collectFees(id, 1) or swapPendingTokenFees
    ///         by creator, feeRecipient, or stranger; only owner may recover without a TWAP floor.
    function test_Review_M1_ShortOracleWindowBlocksNonOwnerBypass() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "Fresh", "FRSH", "ipfs://fresh", address(divFactory), 0, bytes32("fresh-m1"), 0, address(wokb), 0, 0
        );
        address divPool = divFactory.poolOf(token);
        _accrueTokenFees(token, posId, address(wokb), 50_000 ether);
        vm.prank(divPool);
        locker.collectFees(posId);

        // 45s oracle age (< MIN_TWAP_WINDOW = 60s) -> twapAvailable == false
        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 45);

        // V1.6: Creator cannot bypass missing TWAP on a dividend token -> reverts TwapUnavailable
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 10_000 ether, 1);

        // Unrelated attacker is still rejected outright
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 10_000 ether, 1);

        vm.prank(divPool);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 10_000 ether, 1);

        vm.prank(divPool);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);

        // Owner emergency recovery succeeds
        vm.prank(owner);
        uint256 out = locker.swapPendingTokenFees(token, 50_000 ether, 5 ether);
        assertEq(out, 5 ether);
        assertEq(locker.pendingTokenFees(token), 0);
    }

    /// @notice V1.4: ERC-20 quote (USDC) parked token fees also enforce max(minQuoteOut, twapMin) and do not trap funds.
    function test_Review_M1_NonWokbQuoteEnforcesTwapAndRecovers() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "UsdcTok", "UTOK", "ipfs://utok", creator, 0, bytes32("usdc-m1"), 0, address(quote), 0, 0
        );

        // MockSwapRouter outputs amountIn / 10_000 => 100_000_000 (1e8) tokens -> 10_000 quote units (1e-4 ratio).
        _accrueTokenFees(token, posId, address(quote), 100_000_000);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), 100_000_000);

        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(quote), 10_000));

        // Higher TWAP (2x spot) -> creator cannot bypass with minQuoteOut = 1
        int24 higherTick = token < address(quote) ? int24(-85_172) : int24(85_172);
        pool.setTwapWithAge(higherTick, 120);
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 50_000_000, 1);

        // Fair TWAP (1e-4 ratio) -> creator recovers in chunks cleanly
        int24 fairTick = token < address(quote) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 120);
        vm.prank(creator);
        uint256 q1 = locker.swapPendingTokenFees(token, 50_000_000, 1);
        assertEq(q1, 5_000);
        vm.prank(creator);
        uint256 q2 = locker.swapPendingTokenFees(token, 50_000_000, 5_000);
        assertEq(q2, 5_000);
        assertEq(locker.pendingTokenFees(token), 0);
    }

    /// @notice V1.2->V1.3: Per-creator nonce isolation prevents front-running another creator's predicted token address.
    function test_Review_CreatorNonceIsolationBlocksRace() public {
        address predicted = factory.predictToken(creator, "Mine", "MINE", bytes32("salt1"));

        // Attacker launches first with same name/symbol/salt — increments attacker's nonce, NOT creator's
        vm.prank(attacker);
        (address attackerTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "Mine", "MINE", "ipfs://bad", attacker, 0, bytes32("salt1"), 0, address(wokb), 0, 0
        );
        assertTrue(attackerTok != predicted, "attacker gets different address");

        // Creator still deploys to exact predicted address
        vm.prank(creator);
        (address creatorTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "Mine", "MINE", "ipfs://good", creator, 0, bytes32("salt1"), 0, address(wokb), 0, 0
        );
        assertEq(creatorTok, predicted, "creator predicted address preserved");
    }

    /// @notice V1.2->V1.3: Buyback access control and explicit V3 path validation block unauthorized callers and rigged routes.
    function test_Review_BuybackAccessAndRouteValidation() public {
        vm.prank(creator);
        (address mainToken,,) = factory.launchQuoted{value: 0.01 ether}(
            "Main", "MAIN", "ipfs://main", creator, 0, bytes32("main-rev"), 0, address(wokb), 0, 0
        );
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        vm.deal(address(locker), 2 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 2 ether}(mainToken, creator);

        // No unguarded executor bypass: pokeBuyback enforces TWAP guard
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.TwapUnavailable.selector);
        feeRouter.pokeBuyback();

        // Rigged quote route cannot be configured by attacker or without canonical pools
        vm.prank(creator);
        (address usdcTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "UsdcRev", "UREV", "ipfs://urev", creator, 0, bytes32("urev-1"), 0, address(quote), 0, 0
        );
        quote.mint(address(locker), 1_000e6);
        vm.startPrank(address(locker));
        quote.approve(address(feeRouter), 1_000e6);
        feeRouter.routeFeeToken(usdcTok, creator, address(quote), 1_000e6);
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert();
        feeRouter.setQuoteConversionRoute(address(quote), 500, address(attacker), 500, 100, 1e6, 100e6);

        vm.prank(owner);
        vm.expectRevert(FeeRouter.InvalidIntermediate.selector);
        feeRouter.setQuoteConversionRoute(address(quote), 500, address(attacker), 500, 100, 1e6, 100e6);
    }
}
