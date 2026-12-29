// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Regression suite for OKPad V1.4 (M-1 fix): strict TWAP floor across all LpLocker fee swap paths.
contract V1_4TwapEnforcementTest is Test {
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
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal feeRecipient = address(0xFEE1);
    address internal attacker = address(0xBAD);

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

        vm.deal(creator, 10 ether);
        vm.deal(feeRecipient, 10 ether);
        vm.deal(attacker, 10 ether);
        vm.deal(owner, 10 ether);
        vm.deal(address(this), 100 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _launchAndPark(bytes32 salt, uint256 tokenFees) internal returns (address token, uint256 posId, MockV3Pool mockPool) {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "V14 Token", "V14", "ipfs://v14", feeRecipient, 0, salt, 0, address(wokb), 0, 0
        );

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        // Collect with no TWAP -> parks tokenFees
        vm.prank(attacker);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), tokenFees);

        wokb.deposit{value: 50 ether}();
        wokb.transfer(address(swapRouter), 50 ether);

        mockPool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));
    }

    /// @notice M-1: When TWAP is available and spot is depressed below 95% of TWAP, swapPendingTokenFees MUST revert Slippage
    ///         even for creator, feeRecipient, and owner passing minQuoteOut = 1.
    function test_V14_SwapPendingTokenFeesEnforcesTwapFloorForAllCallers() public {
        (address token,, MockV3Pool mockPool) = _launchAndPark(bytes32("twap-floor"), 100_000 ether);

        // MockSwapRouter returns amountIn / 10_000 = 10 ether for 100_000 ether tokens (spot price = 1e-4 OKB/token).
        // Set TWAP 2x higher (2e-4 OKB/token -> tick shifted by ~+6931 for token0, ~-6931 for token1) so spot is 50% below TWAP.
        int24 higherTwapTick = token < address(wokb) ? int24(-85_172) : int24(85_172);
        mockPool.setTwapWithAge(higherTwapTick, 120);

        // Creator tries to dump fees with minQuoteOut = 1 -> MUST revert Slippage (TWAP floor ~9.5 ether > 5 ether spot for 50k)
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 50_000 ether, 1);

        // FeeRecipient tries with minQuoteOut = 1 -> MUST revert Slippage
        vm.prank(feeRecipient);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 50_000 ether, 1);

        // Even owner cannot bypass TWAP floor when TWAP is available!
        vm.prank(owner);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 50_000 ether, 1);

        // Pending fees remain untouched
        assertEq(locker.pendingTokenFees(token), 100_000 ether);
    }

    /// @notice M-1: When TWAP is unavailable (< 60s), creator and feeRecipient CANNOT bypass TWAP via collectFees(id, 1),
    ///         collectFeesForToken(token, 1), or swapPendingTokenFees(token, amt, 1). Only owner may swap without a floor.
    function test_V14_NoTwapBypassRestrictedToOwnerOnly() public {
        (address token, uint256 posId,) = _launchAndPark(bytes32("no-twap"), 100_000 ether);

        // Creator blocked on all three entry points
        vm.startPrank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFeesForToken(token, 1);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 25_000 ether, 1);
        vm.stopPrank();

        // FeeRecipient blocked on all three entry points
        vm.startPrank(feeRecipient);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFeesForToken(token, 1);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 25_000 ether, 1);
        vm.stopPrank();

        // Attacker blocked on all three entry points
        vm.startPrank(attacker);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFeesForToken(token, 1);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 25_000 ether, 1);
        vm.stopPrank();

        // Owner CAN swap without TWAP via swapPendingTokenFees and collectFees
        vm.startPrank(owner);
        uint256 out1 = locker.swapPendingTokenFees(token, 40_000 ether, 4 ether);
        assertEq(out1, 4 ether);
        assertEq(locker.pendingTokenFees(token), 60_000 ether);

        uint256 out2 = locker.collectFees(posId, 6 ether);
        assertEq(out2, 6 ether);
        assertEq(locker.pendingTokenFees(token), 0);
        vm.stopPrank();
    }

    /// @notice Enforce max(minQuoteOut, twapMin): when caller passes minQuoteOut > twapMin and > spot, it MUST revert Slippage.
    function test_V14_EnforcesMaxOfCallerMinOutAndTwapMin() public {
        (address token, uint256 posId, MockV3Pool mockPool) = _launchAndPark(bytes32("max-min"), 100_000 ether);

        // Fair TWAP = 1e-4 OKB/token (40_000 tokens -> 4 ether, twapMin = 3.8 ether)
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        mockPool.setTwapWithAge(fairTick, 120);

        // Spot yields 4 ether, twapMin is ~3.8 ether, but caller requires 5 ether -> reverts Slippage
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 5 ether);

        // Same for collectFees(posId, 11 ether) where spot is 10 ether
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.collectFees(posId, 11 ether);

        // Chunked recovery at fair price succeeds for creator & feeRecipient when spot >= max(minQuoteOut, twapMin)
        vm.prank(creator);
        uint256 c1 = locker.swapPendingTokenFees(token, 40_000 ether, 3 ether);
        assertEq(c1, 4 ether);
        assertEq(locker.pendingTokenFees(token), 60_000 ether);

        vm.prank(feeRecipient);
        uint256 c2 = locker.swapPendingTokenFees(token, 60_000 ether, 6 ether);
        assertEq(c2, 6 ether);
        assertEq(locker.pendingTokenFees(token), 0);
    }
}
