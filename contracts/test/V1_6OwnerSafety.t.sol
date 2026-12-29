// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {ReferralVault} from "../src/ReferralVault.sol";
import {IUniswapV3Pool} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Direct unit and fuzz tests for OKPad V1.6 contract changes:
///         (1) 300 observation slots at launch,
///         (2) Ownable2Step on every ownable contract,
///         (3) MAX_LAUNCH_FEE_OKB hard cap (1 OKB),
///         (4) Creator chunked recovery of parked token fees on dividend tokens with TWAP floor.
contract V1_6OwnerSafetyTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    LaunchpadTokenDeployer internal tokenDeployer;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;
    ReferralVault internal referralVault;

    address internal owner = address(0xA11CE);
    address internal newOwner = address(0x5AFE);
    address internal otherOwner = address(0x5AFE2);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal attacker = address(0xBAD);

    function setUp() public {
        vm.warp(10_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        tokenDeployer = new LaunchpadTokenDeployer(owner);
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
        referralVault = new ReferralVault(owner, 1000);

        vm.startPrank(owner);
        tokenDeployer.setFactory(address(factory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(owner, 100 ether);
        vm.deal(newOwner, 100 ether);
        vm.deal(creator, 100 ether);
        vm.deal(attacker, 100 ether);
        vm.deal(address(swapRouter), 1_000 ether);
        wokb.deposit{value: 500 ether}();
        wokb.transfer(address(swapRouter), 500 ether);
        usdc.mint(address(swapRouter), 10_000_000e6);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 1. Launch observation cardinality = 300
    // ─────────────────────────────────────────────────────────────────────────────

    function test_V1_6_LaunchSetsObservationCardinality300_PlainAndDividend() public {
        assertEq(factory.LAUNCH_OBSERVATION_CARDINALITY(), 300);

        vm.prank(creator);
        (address t1,,) = factory.launch{value: 0.01 ether}("Plain", "PLN", "ipfs://p", creator, 0, bytes32("c1"), 0);
        address p1 = v3Factory.getPool(t1, address(wokb), 10_000);
        (,,,, uint16 cardNext1,,) = IUniswapV3Pool(p1).slot0();
        assertEq(cardNext1, 300, "plain OKB pool should have cardinalityNext == 300");

        vm.prank(creator);
        (address t2,,) = factory.launchQuoted{value: 0.01 ether}(
            "DivUSDC", "DUSD", "ipfs://d", address(divFactory), 0, bytes32("c2"), 0, address(usdc), 200, 0
        );
        address p2 = v3Factory.getPool(t2, address(usdc), 10_000);
        (,,,, uint16 cardNext2,,) = IUniswapV3Pool(p2).slot0();
        assertEq(cardNext2, 300, "dividend USDC pool should have cardinalityNext == 300");
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 2. Two-step ownership on every ownable contract
    // ─────────────────────────────────────────────────────────────────────────────

    function _assertTwoStepLifecycle(Ownable2Step target) internal {
        assertEq(target.owner(), owner);
        assertEq(target.pendingOwner(), address(0));

        // Non-owner cannot start transfer
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        target.transferOwnership(attacker);

        // Step 1: owner nominates newOwner (owner does NOT change yet)
        vm.prank(owner);
        target.transferOwnership(newOwner);
        assertEq(target.owner(), owner, "owner must remain old owner before acceptOwnership");
        assertEq(target.pendingOwner(), newOwner, "pendingOwner must be set");

        // Stranger cannot accept
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        target.acceptOwnership();

        // Owner can overwrite pendingOwner before acceptance
        vm.prank(owner);
        target.transferOwnership(otherOwner);
        assertEq(target.pendingOwner(), otherOwner);

        // Previous nominee can no longer accept
        vm.prank(newOwner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, newOwner));
        target.acceptOwnership();

        // Re-nominate newOwner and complete Step 2
        vm.prank(owner);
        target.transferOwnership(newOwner);

        vm.prank(newOwner);
        target.acceptOwnership();
        assertEq(target.owner(), newOwner, "owner must update after acceptOwnership");
        assertEq(target.pendingOwner(), address(0), "pendingOwner must clear after acceptOwnership");

        // Old owner can no longer call transferOwnership
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        target.transferOwnership(owner);
    }

    function test_V1_6_Ownable2Step_AllOwnableContracts() public {
        _assertTwoStepLifecycle(factory);
        _assertTwoStepLifecycle(feeRouter);
        _assertTwoStepLifecycle(locker);
        _assertTwoStepLifecycle(tokenDeployer);
        _assertTwoStepLifecycle(divFactory);
        _assertTwoStepLifecycle(referralVault);
    }

    function test_V1_6_Ownable2Step_PendingOwnerCannotUseOwnerPrivilegesBeforeAccept() public {
        vm.prank(owner);
        factory.transferOwnership(newOwner);

        // Pending owner cannot change launch fee yet
        vm.prank(newOwner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, newOwner));
        factory.setLaunchFeeOKB(0.05 ether);

        // Current owner still can
        vm.prank(owner);
        factory.setLaunchFeeOKB(0.05 ether);
        assertEq(factory.launchFeeOKB(), 0.05 ether);

        // After acceptOwnership, roles flip
        vm.prank(newOwner);
        factory.acceptOwnership();

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        factory.setLaunchFeeOKB(0.02 ether);

        vm.prank(newOwner);
        factory.setLaunchFeeOKB(0.02 ether);
        assertEq(factory.launchFeeOKB(), 0.02 ether);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 3. Hard maximum on setLaunchFeeOKB (MAX_LAUNCH_FEE_OKB = 1 ether)
    // ─────────────────────────────────────────────────────────────────────────────

    function test_V1_6_LaunchFeeCap_BoundariesAndDefault() public {
        assertEq(factory.launchFeeOKB(), 0.01 ether, "default stays 0.01 OKB");
        assertEq(factory.MAX_LAUNCH_FEE_OKB(), 1 ether, "cap is 1 OKB");

        vm.startPrank(owner);
        factory.setLaunchFeeOKB(0);
        assertEq(factory.launchFeeOKB(), 0);

        factory.setLaunchFeeOKB(1 ether);
        assertEq(factory.launchFeeOKB(), 1 ether);

        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooHigh.selector);
        factory.setLaunchFeeOKB(1 ether + 1);

        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooHigh.selector);
        factory.setLaunchFeeOKB(type(uint256).max);
        vm.stopPrank();

        assertEq(factory.launchFeeOKB(), 1 ether, "fee unchanged after revert");
    }

    function testFuzz_V1_6_LaunchFeeCap(uint256 fee) public {
        uint256 maxFee = factory.MAX_LAUNCH_FEE_OKB();
        vm.prank(owner);
        if (fee > maxFee) {
            vm.expectRevert(DirectLaunchFactory.LaunchFeeTooHigh.selector);
            factory.setLaunchFeeOKB(fee);
        } else {
            factory.setLaunchFeeOKB(fee);
            assertEq(factory.launchFeeOKB(), fee);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 4. Creator chunked clearing of parked fees on dividend tokens (with TWAP floor)
    // ─────────────────────────────────────────────────────────────────────────────

    function _accrueTokenFees(address token, uint256 posId, address quoteAsset, uint128 tokenAmt) internal {
        deal(token, address(npm), tokenAmt);
        (,, address t0,,,,,,,,,) = npm.positions(posId);
        if (t0 == token) {
            npm.accrueFees(posId, tokenAmt, 0);
        } else {
            npm.accrueFees(posId, 0, tokenAmt);
        }
        quoteAsset; // silence unused warning
    }

    function test_V1_6_DividendToken_CreatorClearsParkedFeesInChunksWithTwapFloor_WOKB() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivChunk", "DCHK", "ipfs://dchk", address(divFactory), 0, bytes32("dchk-1"), 0, address(wokb), 0, 0
        );
        address divPool = divFactory.poolOf(token);
        assertEq(factory.feeRecipientOf(token), divPool);

        _accrueTokenFees(token, posId, address(wokb), 100_000 ether);

        // Creator still CANNOT call collectFees directly on a dividend token (must go through divPool)
        vm.prank(creator);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFees(posId);

        // divPool collects -> parks 100_000 tokens because fresh mock pool has no TWAP
        vm.prank(divPool);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), 100_000 ether);

        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));

        // Short oracle history (<60s): creator MUST revert TwapUnavailable
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 45);
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 1);

        // Depressed spot vs higher TWAP (2x): creator MUST revert Slippage (TWAP floor enforced)
        int24 higherTick = token < address(wokb) ? int24(-85_172) : int24(85_172);
        pool.setTwapWithAge(higherTick, 180);
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 1);

        // Unrelated attacker is always rejected
        pool.setTwapWithAge(fairTick, 180);
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 1);

        // Fair TWAP available: creator clears parked fees in two chunks (40k + 60k)
        uint256 divBefore = feeRouter.creatorFees(divPool);
        uint256 treasBefore = feeRouter.treasuryFees();
        uint256 buybackBefore = feeRouter.pendingBuybackOKB();

        vm.prank(creator);
        uint256 out1 = locker.swapPendingTokenFees(token, 40_000 ether, 1);
        assertEq(out1, 4 ether);
        assertEq(locker.pendingTokenFees(token), 60_000 ether);

        vm.prank(creator);
        uint256 out2 = locker.swapPendingTokenFees(token, 60_000 ether, 1);
        assertEq(out2, 6 ether);
        assertEq(locker.pendingTokenFees(token), 0);

        // Verify exact 70 / 10 / 20 split to divPool / treasury / buyback
        assertEq(feeRouter.creatorFees(divPool) - divBefore, 7 ether, "70% to dividend pool");
        assertEq(feeRouter.treasuryFees() - treasBefore, 1 ether, "10% to treasury");
        assertEq(feeRouter.pendingBuybackOKB() - buybackBefore, 2 ether, "20% to buyback");
    }

    function test_V1_6_DividendToken_CreatorClearsParkedFeesInChunksWithTwapFloor_ERC20Quote() public {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivUsdcChunk", "DUCK", "ipfs://duck", address(divFactory), 0, bytes32("duck-1"), 0, address(usdc), 0, 0
        );
        address divPool = divFactory.poolOf(token);

        _accrueTokenFees(token, posId, address(usdc), 100_000_000);
        vm.prank(divPool);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), 100_000_000);

        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(usdc), 10_000));
        int24 fairTick = token < address(usdc) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 180);

        uint256 divBefore = feeRouter.creatorFeesQuote(divPool, address(usdc));
        uint256 treasBefore = feeRouter.treasuryFeesQuote(address(usdc));
        uint256 buybackBefore = feeRouter.pendingBuybackQuote(address(usdc));

        vm.startPrank(creator);
        uint256 q1 = locker.swapPendingTokenFees(token, 50_000_000, 1);
        uint256 q2 = locker.swapPendingTokenFees(token, 50_000_000, 1);
        vm.stopPrank();

        assertEq(q1 + q2, 10_000);
        assertEq(locker.pendingTokenFees(token), 0);
        assertEq(feeRouter.creatorFeesQuote(divPool, address(usdc)) - divBefore, 7_000);
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)) - treasBefore, 1_000);
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)) - buybackBefore, 2_000);
    }
}
