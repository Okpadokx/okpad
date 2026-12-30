// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {RealV3Base, IRealNpm} from "./helpers/RealV3Base.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";

/// What users keep when whoever holds the owner key turns every switch against them. Real Uniswap V3 bytecode.
/// The test contract is the owner.
contract OwnerKeyGuaranteesTest is RealV3Base {
    address internal alice = address(0xA11CE);
    address internal stranger = address(0x57A);
    address internal constant TREASURY = address(0xFEE);
    address internal plain;
    address internal div;
    HolderDividendPool internal pool;

    function setUp() public override {
        super.setUp();
        plain = _launch(address(wokb), false, true, 0);
        div = _launch(address(usd), true, false, 200);
        pool = HolderDividendPool(payable(divFactory.poolOf(div)));
        wokb.transfer(alice, 50 ether);
        usd.transfer(alice, 5_000e6);
        _swap(alice, address(wokb), plain, 50 ether);
        _swap(alice, address(usd), div, 5_000e6);
        vm.warp(block.timestamp + 600);
        locker.collectFeesForToken(plain);
        pool.syncRewards();
    }

    /// Every remaining owner switch, set the way that hurts most within its limits.
    function _turnEverySwitch() internal {
        factory.setLaunchFeeOKB(1 ether);
        factory.setQuote(address(wokb), false, 18, 1, 1, 1);
        factory.setQuote(address(usd), false, 6, 1, 1, 1);
        factory.setQuote(address(btc), false, 8, 1, 1, 1);
        feeRouter.setBuybackSchedule(1 days, 30 days, 500 ether, 500 ether);
        feeRouter.setBuybackCallerReward(0.01 ether, 200);
        feeRouter.setBuybackPriceGuard(2 hours, 2 hours, 1000);
        feeRouter.lockQuoteConversionRoutes();
        feeRouter.setAndLockMainToken(plain);
    }

    function _assertUsersAreWhole() internal {
        // Holders can sell everything, directly on Uniswap and through TaxRouter.
        uint256 half = IERC20(plain).balanceOf(alice) / 2;
        assertGt(_swap(alice, plain, address(wokb), half), 0);
        vm.startPrank(alice);
        uint256 rest = IERC20(plain).balanceOf(alice);
        IERC20(plain).approve(address(taxRouter), rest);
        assertGt(taxRouter.sellForQuote(plain, rest, 1), 0);
        vm.stopPrank();
        assertEq(IERC20(plain).balanceOf(alice), 0);

        // The creator is paid everything it earned.
        uint256 owed = feeRouter.creatorFees(creator);
        assertGt(owed, 0);
        uint256 before = creator.balance;
        vm.prank(creator);
        feeRouter.claimCreatorFees();
        assertEq(creator.balance - before, owed);

        // Holder dividends already earned can be claimed, and the holder can still leave.
        uint256 reward = pool.pendingRewards(alice);
        assertGt(reward, 0);
        before = usd.balanceOf(alice);
        pool.claimFor(alice);
        assertEq(usd.balanceOf(alice) - before, reward);
        assertGt(_swap(alice, div, address(usd), IERC20(div).balanceOf(alice)), 0);

        // The liquidity is where it was.
        assertEq(IRealNpm(npm).ownerOf(locker.positionOf(plain)), address(locker));
        assertEq(IRealNpm(npm).ownerOf(locker.positionOf(div)), address(locker));
    }

    function test_EverySwitchTurned_usersAreWhole() public {
        _turnEverySwitch();
        _assertUsersAreWhole();
    }

    function test_OwnershipHandedToStranger_orRenounced_usersAreWhole() public {
        _turnEverySwitch();
        feeRouter.renounceOwnership();
        locker.renounceOwnership();
        factory.renounceOwnership();
        divFactory.renounceOwnership();
        _assertUsersAreWhole();
    }

    /// Whoever triggers the sweep, and whoever owns the contract, the treasury share goes to the fixed treasury.
    function test_TreasuryCannotBeRedirected() public {
        uint256 owed = feeRouter.treasuryFees();
        assertGt(owed, 0);
        uint256 before = TREASURY.balance;
        vm.prank(stranger);
        feeRouter.claimTreasuryFees();
        assertEq(TREASURY.balance - before, owed);
        assertEq(feeRouter.platformTreasury(), TREASURY);
    }

    function test_WiringCannotBeChangedAfterDeployment() public {
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(stranger, stranger);
        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(stranger);
        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        locker.setFactory(stranger);
        vm.expectRevert();
        divFactory.setTaxRouter(stranger);
        vm.expectRevert();
        factory.setDividendFactory(stranger);
    }

    /// The main token can be chosen once. Whoever chooses it decides where the 20% buyback share is spent, for good.
    function test_MainTokenChoiceIsPermanent() public {
        feeRouter.setAndLockMainToken(plain);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(plain);
        assertEq(feeRouter.mainToken(), plain);
    }

    function test_KeeperAndStrangersHaveNoOwnerPower() public {
        vm.startPrank(stranger);
        bytes memory denied = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger);
        vm.expectRevert(denied);
        factory.setLaunchFeeOKB(0);
        vm.expectRevert(denied);
        factory.setQuote(address(usd), false, 6, 1, 1, 1);
        vm.expectRevert(denied);
        feeRouter.setAndLockMainToken(plain);
        vm.expectRevert(denied);
        feeRouter.setBuybackPriceGuard(30 minutes, 5 minutes, 1000);
        vm.expectRevert(denied);
        feeRouter.transferOwnership(stranger);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(plain, 1, 1);
        vm.stopPrank();
    }
}
