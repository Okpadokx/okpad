// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";

contract MockFactory {
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    function register(address token, address recipient) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = recipient;
    }

    function setQuoteOf(address token, address quote) external {
        quoteOf[token] = quote;
    }
}

contract RevertingReceiver {
    receive() external payable {
        revert("nope");
    }

    function claim(FeeRouter router) external {
        router.claimCreatorFees();
    }
}

contract ReentrantReceiver {
    FeeRouter public router;
    uint256 public hits;

    constructor(FeeRouter router_) {
        router = router_;
    }

    receive() external payable {
        hits += 1;
        if (hits == 1) {
            try router.claimCreatorFees() {} catch {}
        }
    }
}

contract FeeRouterTest is Test {
    FeeRouter internal router;
    MockFactory internal factory;
    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal locker = address(0x10CC);
    address internal creator = address(0xC0FFEE);
    address internal token = address(0xABC);
    address internal wokb = address(0xB0B);
    address internal swapRouter = address(0x5A9);

    function setUp() public {
        factory = new MockFactory();
        factory.register(token, creator);
        router = new FeeRouter(owner, treasury, wokb, swapRouter, address(0xFACA));
        router.setWiring(address(factory), locker);
        vm.deal(locker, 1_000 ether);
    }

    function test_TokenFixedSupplyNoAdminSurface() public {
        LaunchpadToken launched = new LaunchpadToken("Unit", "UNIT", address(this));
        assertEq(launched.totalSupply(), 1_000_000_000 ether);
        launched.transfer(creator, 1 ether);
        launched.burn(1 ether);
        assertEq(launched.totalSupply(), 1_000_000_000 ether - 1 ether);

        (bool ownerOk,) = address(launched).call(abi.encodeWithSignature("owner()"));
        (bool mintOk,) = address(launched).call(abi.encodeWithSignature("mint(address,uint256)", creator, 1));
        (bool pauseOk,) = address(launched).call(abi.encodeWithSignature("pause()"));
        (bool blackOk,) = address(launched).call(abi.encodeWithSignature("blacklist(address)", creator));
        assertFalse(ownerOk);
        assertFalse(mintOk);
        assertFalse(pauseOk);
        assertFalse(blackOk);
    }

    function test_ExactSeventyTenTwentySplit() public {
        uint256 fee = 1 ether;
        vm.prank(locker);
        router.routeFee{value: fee}(token, creator);

        (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare) = router.previewSplit(fee);
        assertEq(treasuryShare, (fee * 1000) / 10_000);
        assertEq(buybackShare, (fee * 2000) / 10_000);
        assertEq(creatorShare, fee - treasuryShare - buybackShare);
        assertEq(router.creatorFees(creator) + router.treasuryFees() + router.pendingBuybackOKB(), fee);
        assertEq(address(router).balance, fee);
    }

    function test_ExactSplitZeroDustFuzz(uint96 raw) public {
        uint256 fee = bound(uint256(raw), 1, 50 ether);
        vm.deal(locker, fee);
        vm.prank(locker);
        router.routeFee{value: fee}(token, creator);
        assertEq(router.creatorFees(creator) + router.treasuryFees() + router.pendingBuybackOKB(), fee);
        assertEq(router.totalFeesCollected(), fee);
        assertEq(address(router).balance, fee);
    }

    function test_CreatorAndTreasuryClaimsAndSecondClaimReverts() public {
        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, creator);

        uint256 creatorShare = router.creatorFees(creator);
        uint256 treasuryShare = router.treasuryFees();

        vm.prank(creator);
        router.claimCreatorFees();
        vm.prank(treasury);
        router.claimTreasuryFees();

        assertEq(creator.balance, creatorShare);
        assertEq(treasury.balance, treasuryShare);

        vm.prank(creator);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimCreatorFees();
        vm.prank(treasury);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimTreasuryFees();
    }

    function test_BuybackRevertsWhileMainTokenUnset() public {
        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, creator);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        router.executeBuybackAndBurn(0.2 ether, 1);
        assertGt(router.pendingBuybackOKB(), 0);
    }

    function test_OnlyLockerCanRouteAndRecipientMustMatch() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        router.routeFee{value: 1 ether}(token, creator);

        vm.prank(locker);
        vm.expectRevert(FeeRouter.RecipientMismatch.selector);
        router.routeFee{value: 1 ether}(token, address(0xBAD));

        vm.prank(locker);
        vm.expectRevert(FeeRouter.UnknownToken.selector);
        router.routeFee{value: 1 ether}(address(0xDEAD), creator);
    }

    function test_ZeroFeeRouteReverts() public {
        vm.prank(locker);
        vm.expectRevert(FeeRouter.ZeroFee.selector);
        router.routeFee{value: 0}(token, creator);
    }

    function test_RevertingCreatorKeepsClaimableBalance() public {
        RevertingReceiver bad = new RevertingReceiver();
        factory.register(token, address(bad));
        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, address(bad));
        uint256 claimable = router.creatorFees(address(bad));
        vm.expectRevert(FeeRouter.ClaimFailed.selector);
        bad.claim(router);
        assertEq(router.creatorFees(address(bad)), claimable);
        assertEq(address(router).balance, 1 ether);
    }

    function test_ReentrantCreatorCannotDoubleClaim() public {
        ReentrantReceiver attacker = new ReentrantReceiver(router);
        factory.register(token, address(attacker));
        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, address(attacker));
        uint256 claimable = router.creatorFees(address(attacker));
        vm.prank(address(attacker));
        router.claimCreatorFees();
        assertEq(address(attacker).balance, claimable);
        assertEq(router.creatorFees(address(attacker)), 0);
        vm.prank(address(attacker));
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimCreatorFees();
    }

    function test_UnauthorizedAdminCallsRevert() public {
        vm.prank(creator);
        vm.expectRevert();
        router.setWiring(address(factory), locker);
        vm.prank(creator);
        vm.expectRevert();
        router.setAndLockMainToken(token);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimTreasuryFees();
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        router.executeBuybackAndBurn(1, 1);
    }

    function test_MainTokenLockIsOneShot() public {
        factory.setQuoteOf(token, wokb);
        router.setAndLockMainToken(token);
        assertTrue(router.mainTokenLocked());
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        router.setAndLockMainToken(token);
    }

    function test_FeeIsolationBetweenRecipients() public {
        address tokenB = address(0xBEEF);
        address creatorB = address(0xB0B0);
        factory.register(tokenB, creatorB);
        vm.prank(locker);
        router.routeFee{value: 1 ether}(token, creator);
        vm.prank(locker);
        router.routeFee{value: 2 ether}(tokenB, creatorB);
        (uint256 cA,,) = router.previewSplit(1 ether);
        (uint256 cB,,) = router.previewSplit(2 ether);
        assertEq(router.creatorFees(creator), cA);
        assertEq(router.creatorFees(creatorB), cB);
    }

    function test_AnyCallerCanSweepTreasuryFeesStrictlyToImmutableTreasury() public {
        address stranger = address(0x57AA);
        vm.prank(locker);
        router.routeFee{value: 5 ether}(token, creator);

        uint256 expectedTreasury = router.treasuryFees();
        assertEq(expectedTreasury, 0.5 ether);

        uint256 strangerBefore = stranger.balance;
        uint256 treasuryBefore = treasury.balance;

        vm.prank(stranger);
        router.claimTreasuryFees();

        assertEq(stranger.balance, strangerBefore, "stranger receives no OKB");
        assertEq(treasury.balance - treasuryBefore, expectedTreasury, "treasury receives full 10%");
        assertEq(router.treasuryFees(), 0);

        vm.prank(treasury);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimTreasuryFees();
    }

    function test_AnyCallerCanSweepQuoteTreasuryFeesStrictlyToImmutableTreasury() public {
        address stranger = address(0x57AA);
        LaunchpadToken quote = new LaunchpadToken("MockUSDC", "mUSDC", locker);
        factory.setQuoteOf(token, address(quote));
        uint256 feeAmount = 1_000 ether;

        vm.startPrank(locker);
        quote.approve(address(router), feeAmount);
        router.routeFeeToken(token, creator, address(quote), feeAmount);
        vm.stopPrank();

        uint256 expectedTreasury = router.treasuryFeesQuote(address(quote));
        assertEq(expectedTreasury, 100 ether);

        vm.prank(stranger);
        router.claimTreasuryFeesQuote(address(quote));

        assertEq(quote.balanceOf(stranger), 0, "stranger receives no quote tokens");
        assertEq(quote.balanceOf(treasury), expectedTreasury, "treasury receives full 10% quote");
        assertEq(router.treasuryFeesQuote(address(quote)), 0);

        vm.prank(stranger);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        router.claimTreasuryFeesQuote(address(quote));
    }
}
