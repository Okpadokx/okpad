// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Unit proofs for OKPad V1.1 security fixes:
///         1) FeeRouter.receive() (WOKB-only) unblocking ERC-20 quote buybacks
///         2) LpLocker.collectFees slippage protection (explicit minQuoteOut + 5m TWAP floor)
///         3) FeeRouter.executeBuybackAndBurn* rejecting minTokensOut == 0
contract OKPadV1_1SecurityFixesTest is Test {
    address internal owner = address(0xA11CE);
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC0DE);
    address internal stranger = address(0xBEEF);

    MockWOKB internal wokb;
    MockQuoteERC20 internal quote;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;

    function setUp() public {
        wokb = new MockWOKB();
        quote = new MockQuoteERC20("USD Coin", "USDC", 6);
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb)
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        factory.setQuote(address(quote), true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
        vm.stopPrank();

        vm.deal(creator, 100 ether);
        vm.deal(stranger, 10 ether);
        vm.deal(address(this), 100 ether);
    }

    function _launch(address q, bytes32 salt) internal returns (address token, uint256 posId) {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: factory.launchFeeOKB()}(
            "Token", "TKN", "ipfs://tkn", creator, 0, salt, 0, q, 0, 0
        );
    }

    // -------------------------------------------------------------------------
    // Fix 1: FeeRouter.receive() accepts WOKB unwrap and rejects arbitrary OKB
    // -------------------------------------------------------------------------

    function test_FeeRouter_ReceiveAcceptsWokbUnwrap() public {
        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(feeRouter), 1 ether);

        vm.prank(address(feeRouter));
        wokb.withdraw(1 ether);

        assertEq(address(feeRouter).balance, 1 ether);
    }

    function test_FeeRouter_ReceiveRejectsDirectOKBFromStranger() public {
        vm.prank(stranger);
        (bool ok, bytes memory data) = address(feeRouter).call{value: 1 ether}("");
        assertFalse(ok);
        assertEq(bytes4(data), FeeRouter.OnlyWokb.selector);
    }

    function test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken() public {
        // Launch mainToken paired with WOKB and a quoteToken paired with USDC
        (address mainToken,) = _launch(address(wokb), bytes32(uint256(101)));
        (address quoteToken, uint256 quotePosId) = _launch(address(quote), bytes32(uint256(102)));

        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        // Register a quote <-> WOKB 500 bps pool so FeeRouter._swapQuoteToWokb finds a route
        address quoteWokbPool = address(new MockV3Pool(address(quote), address(wokb), 500, 1 << 96));
        (address t0, address t1) = address(quote) < address(wokb)
            ? (address(quote), address(wokb))
            : (address(wokb), address(quote));
        v3Factory.registerPool(t0, t1, 500, quoteWokbPool);

        // Seed swapRouter with WOKB (for quote -> WOKB) and mainToken (for WOKB -> mainToken)
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);
        npm.seedRouter(mainToken, address(swapRouter), 100_000_000 ether);

        // Accrue 50_000_000 USDC units (50 USDC) in quotePosId and collect into FeeRouter
        uint128 quoteFee = 50_000_000;
        quote.mint(address(npm), quoteFee);
        (,, address posToken0,,,,,,,,,) = npm.positions(quotePosId);
        if (posToken0 == address(quote)) {
            npm.accrueFees(quotePosId, quoteFee, 0);
        } else {
            npm.accrueFees(quotePosId, 0, quoteFee);
        }
        locker.collectFeesForToken(quoteToken);

        // 20% of 50_000_000 = 10_000_000 pendingBuybackQuote
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), 10_000_000);

        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        // MockSwapRouter: 10_000_000 quote -> 1_000 WOKB -> unwrapped to 1_000 wei OKB -> re-wrapped -> 10_000_000 mainToken
        bytes memory path = abi.encodePacked(address(quote), uint24(500), address(wokb));
        vm.prank(owner);
        uint256 burned = feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, path, 1, 1);

        assertGt(burned, 0);
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), 0);
        assertEq(feeRouter.totalOkbSpentOnBuybacks(), 1_000);
        assertEq(feeRouter.totalMainTokenBurned(), burned);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + burned);
    }

    // -------------------------------------------------------------------------
    // Fix 3: FeeRouter buyback rejects minTokensOut == 0
    // -------------------------------------------------------------------------

    function test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut() public {
        (address mainToken,) = _launch(address(wokb), bytes32(uint256(201)));
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        vm.deal(address(locker), 1 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 1 ether}(mainToken, creator);

        vm.prank(owner);
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurn(0.2 ether, 0);
    }

    function test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut() public {
        (address mainToken,) = _launch(address(wokb), bytes32(uint256(202)));
        (address quoteToken,) = _launch(address(quote), bytes32(uint256(203)));
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        quote.mint(address(locker), 10_000_000);
        vm.startPrank(address(locker));
        quote.approve(address(feeRouter), 10_000_000);
        feeRouter.routeFeeToken(quoteToken, creator, address(quote), 10_000_000);
        vm.stopPrank();

        vm.prank(owner);
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 2_000_000, abi.encodePacked(address(quote), uint24(500), address(wokb)), 1, 0);
    }

    // -------------------------------------------------------------------------
    // Fix 2: LpLocker.collectFees slippage protection (explicit + 5m TWAP)
    // -------------------------------------------------------------------------

    function test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced() public {
        (address token, uint256 posId) = _launch(address(wokb), bytes32(uint256(301)));
        uint256 tokenFees = 50_000 ether;

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        // Set fair TWAP so non-owner caller can collect with explicit minQuoteOut
        address pool = v3Factory.getPool(token, address(wokb), locker.POOL_FEE());
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        MockV3Pool(pool).setTwap(fairTick);

        // MockSwapRouter outputs tokenFees / 10_000 = 5 ether; asking for 5 ether + 1 reverts Slippage
        uint256 expectedOut = tokenFees / 10_000;
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.collectFees(posId, expectedOut + 1);

        vm.expectRevert(LpLocker.Slippage.selector);
        locker.collectFeesForToken(token, expectedOut + 1);

        // Asking for exact expectedOut succeeds
        uint256 routed = locker.collectFeesForToken(token, expectedOut);
        assertEq(routed, expectedOut);
        assertEq(locker.pendingTokenFees(token), 0);
    }

    function test_LpLocker_CollectFees_TwapFloorBlocksSandwich() public {
        (address token, uint256 posId) = _launch(address(wokb), bytes32(uint256(302)));
        uint256 tokenFees = 50_000 ether;

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        // Configure pool TWAP at 1:1 (tick 0 => expectedQuoteOut == 50_000 ether, 5% floor = 47_500 ether).
        // MockSwapRouter only yields 5 ether (simulating a heavily sandwiched pool).
        address pool = v3Factory.getPool(token, address(wokb), locker.POOL_FEE());
        MockV3Pool(pool).setTwap(0);

        // 1-arg permissionless collectFees catches the TWAP-enforced revert and preserves tokenFees in pendingTokenFees
        uint256 routed = locker.collectFees(posId);
        assertEq(routed, 0);
        assertEq(locker.pendingTokenFees(token), tokenFees);

        // 2-arg strict collectFees reverts with Slippage because effectiveMinOut = max(minQuoteOut, twapMin)
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.collectFees(posId, 1);
    }

    function test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice() public {
        (address token, uint256 posId) = _launch(address(wokb), bytes32(uint256(303)));
        uint256 tokenFees = 50_000 ether;

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        // Compute tick corresponding to MockSwapRouter's 1/10_000 rate (1 token = 1e-4 WOKB)
        uint160 fairSqrt = token < address(wokb)
            ? LaunchMath.sqrtPriceX96FromAmounts(1 ether, 10_000 ether)
            : LaunchMath.sqrtPriceX96FromAmounts(10_000 ether, 1 ether);
        int24 fairTick = LaunchMath.getTickAtSqrtRatio(fairSqrt);

        address pool = v3Factory.getPool(token, address(wokb), locker.POOL_FEE());
        MockV3Pool(pool).setTwap(fairTick);

        uint256 routed = locker.collectFees(posId);
        assertEq(routed, tokenFees / 10_000);
        assertEq(locker.pendingTokenFees(token), 0);
    }
}
