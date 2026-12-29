// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {MockQuoteERC20} from "./helpers/OKPadMocks.sol";

contract FeeRouterFactoryMock {
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    function register(address token, address recipient, address quote) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = recipient;
        quoteOf[token] = quote;
    }
}

/// @notice Focused FeeRouter accounting: 70/10/20 rounding, buyback reserve, claims, and access control.
contract OKPadFeeRouterTest is Test {
    FeeRouter internal router;
    FeeRouterFactoryMock internal factory;
    MockQuoteERC20 internal quote;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal locker = address(0x10CC);
    address internal taxRouter = address(0x7A8);
    address internal creator = address(0xC0FFEE);
    address internal stranger = address(0xBAD);
    address internal token = address(0xABC);
    address internal wokb = address(0xB0B);

    function setUp() public {
        factory = new FeeRouterFactoryMock();
        quote = new MockQuoteERC20("Quote", "QTE", 6);
        factory.register(token, creator, address(quote));
        router = new FeeRouter(owner, treasury, wokb, address(0x5A9), address(0xFACA));
        router.setWiring(address(factory), locker);
        router.setTaxRouter(taxRouter);
        vm.deal(locker, 1_000 ether);
        vm.deal(taxRouter, 1_000 ether);
    }

    function test_SplitRoundingAssignsFloorDustToCreator() public {
        (uint256 c1, uint256 t1, uint256 b1) = router.previewSplit(1);
        assertEq(t1, 0);
        assertEq(b1, 0);
        assertEq(c1, 1);

        (uint256 c9, uint256 t9, uint256 b9) = router.previewSplit(9);
        assertEq(t9, 0);
        assertEq(b9, 1);
        assertEq(c9, 8);

        (uint256 c10, uint256 t10, uint256 b10) = router.previewSplit(10);
        assertEq(t10, 1);
        assertEq(b10, 2);
        assertEq(c10, 7);

        (uint256 c, uint256 t, uint256 b) = router.previewSplit(1 ether);
        assertEq(t, 0.1 ether);
        assertEq(b, 0.2 ether);
        assertEq(c, 0.7 ether);
        assertEq(c + t + b, 1 ether);
    }

    function test_SplitRoundingFuzzConservesEveryWei(uint96 raw) public {
        uint256 fee = bound(uint256(raw), 1, 100 ether);
        (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare) = router.previewSplit(fee);
        assertEq(treasuryShare, (fee * 1_000) / 10_000);
        assertEq(buybackShare, (fee * 2_000) / 10_000);
        assertEq(creatorShare, fee - treasuryShare - buybackShare);
        assertEq(creatorShare + treasuryShare + buybackShare, fee);
        assertGe(creatorShare * 10_000, fee * 7_000);
    }

    function test_BuybackReserveAccumulatesWhileMainTokenUnset() public {
        assertEq(router.mainToken(), address(0));
        assertFalse(router.mainTokenLocked());

        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, creator);

        assertEq(router.pendingBuybackOKB(), 0.2 ether);
        assertEq(router.creatorFees(creator), 0.7 ether);
        assertEq(router.treasuryFees(), 0.1 ether);

        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        router.executeBuybackAndBurn(0.2 ether, 1);
        assertEq(router.pendingBuybackOKB(), 0.2 ether);
        assertEq(address(router).balance, 1 ether);
    }

    function test_CreatorAndTreasuryClaimFlows() public {
        vm.prank(locker);
        router.routeFee{value: 2 ether}(token, creator);

        uint256 creatorShare = router.creatorFees(creator);
        uint256 treasuryShare = router.treasuryFees();
        assertEq(creatorShare, 1.4 ether);
        assertEq(treasuryShare, 0.2 ether);

        vm.prank(creator);
        router.claimCreatorFees();
        assertEq(creator.balance, creatorShare);
        assertEq(router.creatorFees(creator), 0);

        // Permissionless sweep: stranger can trigger, funds go strictly to immutable treasury
        uint256 strangerBefore = stranger.balance;
        vm.prank(stranger);
        router.claimTreasuryFees();
        assertEq(stranger.balance, strangerBefore);
        assertEq(treasury.balance, treasuryShare);
        assertEq(router.treasuryFees(), 0);

        vm.prank(treasury);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimTreasuryFees();

        vm.prank(creator);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimCreatorFees();

        // Buyback share stays reserved.
        assertEq(router.pendingBuybackOKB(), 0.4 ether);
        assertEq(address(router).balance, 0.4 ether);
    }

    function test_QuoteFeeSplitClaimAndReserve() public {
        quote.mint(locker, 1_000_000);
        vm.startPrank(locker);
        quote.approve(address(router), 1_000_000);
        router.routeFeeToken(token, creator, address(quote), 1_000_000);
        vm.stopPrank();

        assertEq(router.creatorFeesQuote(creator, address(quote)), 700_000);
        assertEq(router.treasuryFeesQuote(address(quote)), 100_000);
        assertEq(router.pendingBuybackQuote(address(quote)), 200_000);

        vm.prank(creator);
        router.claimCreatorFeesQuote(address(quote));
        assertEq(quote.balanceOf(creator), 700_000);

        vm.prank(treasury);
        router.claimTreasuryFeesQuote(address(quote));
        assertEq(quote.balanceOf(treasury), 100_000);

        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        router.executeBuybackAndBurnQuote(address(quote), 200_000, abi.encodePacked(address(quote), uint24(3000), address(wokb)), 1, 1);
        assertEq(router.pendingBuybackQuote(address(quote)), 200_000);
    }

    function test_TaxRouterMayRouteAfterItIsLocked() public {
        vm.prank(taxRouter);
        router.routeFee{value: 1 ether}(token, creator);
        assertEq(router.creatorFees(creator), 0.7 ether);
        assertEq(router.pendingBuybackOKB(), 0.2 ether);
    }

    function test_AccessControlOnRoutingWiringAndMainToken() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        router.routeFee{value: 1 ether}(token, creator);

        vm.prank(locker);
        vm.expectRevert(FeeRouter.RecipientMismatch.selector);
        router.routeFee{value: 1 ether}(token, stranger);

        vm.prank(locker);
        vm.expectRevert(FeeRouter.UnknownToken.selector);
        router.routeFee{value: 1 ether}(address(0xDEAD), creator);

        vm.prank(stranger);
        vm.expectRevert();
        router.setWiring(address(factory), locker);

        vm.prank(stranger);
        vm.expectRevert();
        router.setTaxRouter(taxRouter);

        vm.prank(stranger);
        vm.expectRevert();
        router.setAndLockMainToken(token);

        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        router.setWiring(address(factory), locker);

        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        router.setTaxRouter(taxRouter);
    }

    function test_QuoteRouteRejectsNativeQuoteAndMismatch() public {
        vm.prank(locker);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        router.routeFeeToken(token, creator, wokb, 1);

        vm.prank(locker);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        router.routeFeeToken(token, creator, address(0x1234), 1);
    }
}
