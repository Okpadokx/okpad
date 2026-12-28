// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReferralVault} from "../src/ReferralVault.sol";
import {IReferralVault} from "../src/interfaces/IReferralVault.sol";

contract MockERC20 is ERC20 {
    uint8 private immutable _dec;

    constructor(string memory name_, string memory symbol_, uint8 dec_) ERC20(name_, symbol_) {
        _dec = dec_;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract FeeOnTransferERC20 is ERC20 {
    uint256 public constant FEE_BPS = 500; // 5% transfer fee

    constructor() ERC20("FeeToken", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = (value * FEE_BPS) / 10_000;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

contract MaliciousNativeClaimer {
    ReferralVault public immutable vault;
    uint256 public reentryAttempts;
    bool public reentrySucceeded;

    constructor(ReferralVault vault_) {
        vault = vault_;
    }

    function attackClaim() external {
        vault.claimNative();
    }

    receive() external payable {
        if (reentryAttempts == 0) {
            reentryAttempts += 1;
            try vault.claimNative() {
                reentrySucceeded = true;
            } catch {
                reentrySucceeded = false;
            }
        }
    }
}

contract ReentrantCallbackERC20 is ERC20 {
    ReferralVault public vault;
    address public attacker;
    bool public armed;
    bool public reentrySucceeded;

    constructor() ERC20("Reentrant", "REENT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(ReferralVault vault_, address attacker_) external {
        vault = vault_;
        attacker = attacker_;
        armed = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from == address(vault) && to == attacker) {
            armed = false;
            (bool ok,) = attacker.call(abi.encodeWithSignature("reenter()"));
            reentrySucceeded = ok;
        }
    }
}

contract MaliciousERC20Claimer {
    ReferralVault public immutable vault;
    address public immutable token;
    bool public reenterCalled;
    bool public reentrySucceeded;

    constructor(ReferralVault vault_, address token_) {
        vault = vault_;
        token = token_;
    }

    function attackClaim() external {
        vault.claim(token);
    }

    function reenter() external {
        reenterCalled = true;
        try vault.claim(token) {
            reentrySucceeded = true;
        } catch {
            reentrySucceeded = false;
        }
    }
}

contract OKPadReferralVaultTest is Test {
    ReferralVault public vault;
    MockERC20 public usdc;
    MockERC20 public wokb;

    address public owner = makeAddr("owner");
    address public router = makeAddr("router");
    address public alice = makeAddr("alice");
    address public bob = makeAddr("bob");
    address public charlie = makeAddr("charlie");
    address public dave = makeAddr("dave");

    function setUp() public {
        vault = new ReferralVault(owner, 2_000); // 20% default
        usdc = new MockERC20("USD Coin", "USDC", 6);
        wokb = new MockERC20("Wrapped OKB", "WOKB", 18);

        vm.prank(owner);
        vault.setAuthorizedRouter(router, true);
    }

    /*//////////////////////////////////////////////////////////////
                            CONSTRUCTOR & ADMIN
    //////////////////////////////////////////////////////////////*/

    function test_ConstructorDefaults() public view {
        assertEq(vault.owner(), owner);
        assertEq(vault.referralBps(), 2_000);
        assertEq(vault.MAX_REFERRAL_BPS(), 2_500);
        assertEq(vault.DEFAULT_REFERRAL_BPS(), 2_000);
        assertTrue(vault.authorizedRouters(router));
    }

    function test_ConstructorRevertsOnZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new ReferralVault(address(0), 2_000);
    }

    function test_ConstructorRevertsAboveMaxBps() public {
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferralBpsExceedsMax.selector, 2_501, 2_500));
        new ReferralVault(owner, 2_501);
    }

    function test_SetReferralBpsWithinCap() public {
        vm.prank(owner);
        vm.expectEmit(false, false, false, true);
        emit IReferralVault.ReferralBpsUpdated(2_000, 2_500);
        vault.setReferralBps(2_500);
        assertEq(vault.referralBps(), 2_500);

        vm.prank(owner);
        vault.setReferralBps(0);
        assertEq(vault.referralBps(), 0);
    }

    function test_SetReferralBpsRevertsAboveMax() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferralBpsExceedsMax.selector, 2_501, 2_500));
        vault.setReferralBps(2_501);
    }

    function test_SetReferralBpsRevertsForNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setReferralBps(1_000);
    }

    function test_SetAuthorizedRouterRevertsOnZeroAddress() public {
        vm.prank(owner);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        vault.setAuthorizedRouter(address(0), true);
    }

    /*//////////////////////////////////////////////////////////////
                          REFERRER BINDING RULES
    //////////////////////////////////////////////////////////////*/

    function test_BindReferrerDirectly() public {
        vm.prank(alice);
        vm.expectEmit(true, true, false, true);
        emit IReferralVault.ReferrerBound(alice, bob);
        vault.bindReferrer(bob);

        assertEq(vault.referrerOf(alice), bob);
        assertEq(vault.referralCount(bob), 1);
    }

    function test_RecordReferralByAuthorizedRouter() public {
        vm.prank(router);
        vm.expectEmit(true, true, false, true);
        emit IReferralVault.ReferrerBound(alice, bob);
        vault.recordReferral(alice, bob);

        assertEq(vault.referrerOf(alice), bob);
        assertEq(vault.referralCount(bob), 1);
    }

    function test_RecordReferralRevertsForUnauthorizedCaller() public {
        vm.prank(charlie);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.UnauthorizedRouter.selector, charlie));
        vault.recordReferral(alice, bob);
    }

    function test_SelfReferralReverts() public {
        vm.prank(alice);
        vm.expectRevert(IReferralVault.SelfReferral.selector);
        vault.bindReferrer(alice);

        vm.prank(router);
        vm.expectRevert(IReferralVault.SelfReferral.selector);
        vault.recordReferral(alice, alice);
    }

    function test_ZeroAddressReferralReverts() public {
        vm.prank(alice);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        vault.bindReferrer(address(0));

        vm.prank(router);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        vault.recordReferral(address(0), bob);
    }

    function test_RebindingReverts() public {
        vm.prank(alice);
        vault.bindReferrer(bob);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferrerAlreadyBound.selector, alice, bob));
        vault.bindReferrer(charlie);

        vm.prank(router);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferrerAlreadyBound.selector, alice, bob));
        vault.recordReferral(alice, charlie);
    }

    function test_CircularTwoHopReferralReverts() public {
        vm.prank(alice);
        vault.bindReferrer(bob);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.CircularReferral.selector, bob, alice));
        vault.bindReferrer(alice);

        vm.prank(router);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.CircularReferral.selector, bob, alice));
        vault.recordReferral(bob, alice);
    }

    /*//////////////////////////////////////////////////////////////
                      MULTI-TOKEN ERC-20 ACCRUAL & CLAIM
    //////////////////////////////////////////////////////////////*/

    function test_MultiTokenERC20AccrualAndClaim() public {
        vm.prank(alice);
        vault.bindReferrer(bob);
        vm.prank(charlie);
        vault.bindReferrer(bob);

        assertEq(vault.referralCount(bob), 2);

        usdc.mint(router, 10_000e6);
        wokb.mint(router, 100e18);

        vm.startPrank(router);
        usdc.approve(address(vault), type(uint256).max);
        wokb.approve(address(vault), type(uint256).max);

        // 20% of 1000 USDC = 200 USDC
        vm.expectEmit(true, true, true, true);
        emit IReferralVault.ReferralFeeAccrued(bob, alice, address(usdc), 200e6);
        uint256 accruedUsdc1 = vault.accrueFee(alice, address(usdc), 1_000e6);
        assertEq(accruedUsdc1, 200e6);

        // 20% of 500 USDC = 100 USDC from second trader
        uint256 accruedUsdc2 = vault.accrueFee(charlie, address(usdc), 500e6);
        assertEq(accruedUsdc2, 100e6);

        // 20% of 10 WOKB = 2 WOKB
        uint256 accruedWokb = vault.accrueFee(alice, address(wokb), 10e18);
        assertEq(accruedWokb, 2e18);
        vm.stopPrank();

        assertEq(vault.claimable(bob, address(usdc)), 300e6);
        assertEq(vault.totalClaimable(address(usdc)), 300e6);
        assertEq(vault.claimable(bob, address(wokb)), 2e18);
        assertEq(vault.totalClaimable(address(wokb)), 2e18);

        // Claim USDC
        vm.prank(bob);
        vm.expectEmit(true, true, false, true);
        emit IReferralVault.ReferralClaimed(bob, address(usdc), 300e6);
        uint256 claimedUsdc = vault.claim(address(usdc));
        assertEq(claimedUsdc, 300e6);
        assertEq(usdc.balanceOf(bob), 300e6);
        assertEq(vault.claimable(bob, address(usdc)), 0);
        assertEq(vault.totalClaimable(address(usdc)), 0);
        assertEq(vault.totalEarned(bob, address(usdc)), 300e6);
        assertEq(vault.totalClaimed(bob, address(usdc)), 300e6);

        // Second claim reverts
        vm.prank(bob);
        vm.expectRevert(IReferralVault.NothingToClaim.selector);
        vault.claim(address(usdc));

        // Claim WOKB independently
        vm.prank(bob);
        uint256 claimedWokb = vault.claim(address(wokb));
        assertEq(claimedWokb, 2e18);
        assertEq(wokb.balanceOf(bob), 2e18);
    }

    function test_AccrueFeeReturnsZeroWhenUnboundOrZeroBps() public {
        usdc.mint(router, 1_000e6);
        vm.startPrank(router);
        usdc.approve(address(vault), type(uint256).max);
        uint256 accruedUnbound = vault.accrueFee(alice, address(usdc), 1_000e6);
        vm.stopPrank();
        assertEq(accruedUnbound, 0);
        assertEq(usdc.balanceOf(address(vault)), 0);

        vm.prank(alice);
        vault.bindReferrer(bob);
        vm.prank(owner);
        vault.setReferralBps(0);

        vm.prank(router);
        uint256 accruedZeroBps = vault.accrueFee(alice, address(usdc), 1_000e6);
        assertEq(accruedZeroBps, 0);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_FeeOnTransferTokenRespectsActualReceivedDelta() public {
        FeeOnTransferERC20 fot = new FeeOnTransferERC20();
        vm.prank(alice);
        vault.bindReferrer(bob);

        fot.mint(router, 10_000e18);
        vm.startPrank(router);
        fot.approve(address(vault), type(uint256).max);
        // 20% of 1000 = 200 sent, 5% fee = 10 burned, 190 received
        uint256 accrued = vault.accrueFee(alice, address(fot), 1_000e18);
        vm.stopPrank();

        assertEq(accrued, 190e18);
        assertEq(vault.claimable(bob, address(fot)), 190e18);
        assertEq(vault.totalClaimable(address(fot)), 190e18);
        assertLe(vault.totalClaimable(address(fot)), fot.balanceOf(address(vault)));

        vm.prank(bob);
        vault.claim(address(fot));
        assertEq(vault.totalClaimable(address(fot)), 0);
    }

    /*//////////////////////////////////////////////////////////////
                        NATIVE OKB ACCRUAL & CLAIM
    //////////////////////////////////////////////////////////////*/

    function test_NativeAccrualAndClaim() public {
        vm.prank(alice);
        vault.bindReferrer(bob);

        vm.deal(router, 5 ether);
        uint256 share = vault.quoteReferralShare(5 ether);
        assertEq(share, 1 ether);

        vm.prank(router);
        vm.expectEmit(true, true, true, true);
        emit IReferralVault.ReferralFeeAccrued(bob, alice, address(0), 1 ether);
        uint256 accrued = vault.accrueNativeFee{value: share}(alice);
        assertEq(accrued, 1 ether);
        assertEq(vault.claimableNative(bob), 1 ether);
        assertEq(vault.totalClaimable(address(0)), 1 ether);

        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        vm.expectEmit(true, true, false, true);
        emit IReferralVault.ReferralClaimed(bob, address(0), 1 ether);
        uint256 claimed = vault.claimNative();
        assertEq(claimed, 1 ether);
        assertEq(bob.balance - bobBefore, 1 ether);
        assertEq(vault.claimableNative(bob), 0);
        assertEq(vault.totalClaimable(address(0)), 0);

        vm.prank(bob);
        vm.expectRevert(IReferralVault.NothingToClaim.selector);
        vault.claimNative();
    }

    function test_NativeAccrueRevertsForUnboundTraderAndDirectTransfer() public {
        vm.deal(router, 2 ether);

        vm.prank(router);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.NoReferrerBound.selector, alice));
        vault.accrueNativeFee{value: 1 ether}(alice);

        vm.prank(router);
        (bool ok,) = address(vault).call{value: 0.5 ether}("");
        assertFalse(ok);
    }

    function test_ClaimRevertsOnZeroTokenAddress() public {
        vm.prank(bob);
        vm.expectRevert(IReferralVault.InvalidToken.selector);
        vault.claim(address(0));
    }

    /*//////////////////////////////////////////////////////////////
                          REENTRANCY PROTECTION
    //////////////////////////////////////////////////////////////*/

    function test_ReentrancyBlockedOnClaimNative() public {
        MaliciousNativeClaimer attacker = new MaliciousNativeClaimer(vault);

        vm.prank(alice);
        vault.bindReferrer(address(attacker));
        vm.prank(charlie);
        vault.bindReferrer(bob);

        // Fund vault with both attacker's 1 OKB and bob's 5 OKB
        vm.deal(router, 10 ether);
        vm.startPrank(router);
        vault.accrueNativeFee{value: 1 ether}(alice);
        vault.accrueNativeFee{value: 5 ether}(charlie);
        vm.stopPrank();

        attacker.attackClaim();

        assertEq(attacker.reentryAttempts(), 1);
        assertFalse(attacker.reentrySucceeded());
        assertEq(address(attacker).balance, 1 ether);
        assertEq(vault.claimableNative(address(attacker)), 0);
        assertEq(vault.claimableNative(bob), 5 ether);
        assertEq(address(vault).balance, 5 ether);
    }

    function test_ReentrancyBlockedOnClaimERC20() public {
        ReentrantCallbackERC20 evilToken = new ReentrantCallbackERC20();
        MaliciousERC20Claimer attacker = new MaliciousERC20Claimer(vault, address(evilToken));

        vm.prank(alice);
        vault.bindReferrer(address(attacker));
        vm.prank(charlie);
        vault.bindReferrer(bob);

        evilToken.mint(router, 10_000e18);
        vm.startPrank(router);
        evilToken.approve(address(vault), type(uint256).max);
        vault.accrueFee(alice, address(evilToken), 1_000e18); // 200 for attacker
        vault.accrueFee(charlie, address(evilToken), 5_000e18); // 1000 for bob
        vm.stopPrank();

        evilToken.arm(vault, address(attacker));
        attacker.attackClaim();

        assertTrue(attacker.reenterCalled());
        assertFalse(attacker.reentrySucceeded());
        assertEq(evilToken.balanceOf(address(attacker)), 200e18);
        assertEq(vault.claimable(bob, address(evilToken)), 1_000e18);
        assertEq(evilToken.balanceOf(address(vault)), 1_000e18);
    }

    /*//////////////////////////////////////////////////////////////
                              FUZZ TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzz_AccrueAndClaimERC20(uint256 totalFee, uint256 bps) public {
        bps = bound(bps, 0, 2_500);
        totalFee = bound(totalFee, 0, 1e30);

        vm.prank(owner);
        vault.setReferralBps(bps);

        vm.prank(alice);
        vault.bindReferrer(bob);

        uint256 expectedShare = (totalFee * bps) / 10_000;
        usdc.mint(router, expectedShare);

        vm.startPrank(router);
        usdc.approve(address(vault), expectedShare);
        uint256 accrued = vault.accrueFee(alice, address(usdc), totalFee);
        vm.stopPrank();

        assertEq(accrued, expectedShare);
        assertEq(vault.claimable(bob, address(usdc)), expectedShare);
        assertEq(vault.totalClaimable(address(usdc)), expectedShare);
        assertLe(vault.totalClaimable(address(usdc)), usdc.balanceOf(address(vault)));

        if (expectedShare > 0) {
            vm.prank(bob);
            uint256 claimed = vault.claim(address(usdc));
            assertEq(claimed, expectedShare);
            assertEq(usdc.balanceOf(bob), expectedShare);
            assertEq(vault.totalClaimable(address(usdc)), 0);
        }
    }

    function testFuzz_AccrueAndClaimNative(uint256 amount) public {
        amount = bound(amount, 1, 10_000 ether);

        vm.prank(alice);
        vault.bindReferrer(bob);

        vm.deal(router, amount);
        vm.prank(router);
        uint256 accrued = vault.accrueNativeFee{value: amount}(alice);

        assertEq(accrued, amount);
        assertEq(vault.claimableNative(bob), amount);
        assertLe(vault.totalClaimable(address(0)), address(vault).balance);

        uint256 beforeBal = bob.balance;
        vm.prank(bob);
        uint256 claimed = vault.claimNative();
        assertEq(claimed, amount);
        assertEq(bob.balance - beforeBal, amount);
        assertEq(vault.totalClaimable(address(0)), 0);
    }

    function testFuzz_NoSelfOrCircularReferral(address trader, address ref) public {
        vm.assume(trader != address(0) && ref != address(0));

        if (trader == ref) {
            vm.prank(trader);
            vm.expectRevert(IReferralVault.SelfReferral.selector);
            vault.bindReferrer(ref);
            return;
        }

        vm.prank(trader);
        vault.bindReferrer(ref);

        vm.prank(ref);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.CircularReferral.selector, ref, trader));
        vault.bindReferrer(trader);
    }

    function testFuzz_BpsCapEnforced(uint256 badBps) public {
        badBps = bound(badBps, 2_501, type(uint256).max);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferralBpsExceedsMax.selector, badBps, 2_500));
        vault.setReferralBps(badBps);
    }
}
