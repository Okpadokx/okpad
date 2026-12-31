// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {FeeRouter} from "../../src/FeeRouter.sol";
import {LaunchpadToken} from "../../src/LaunchpadToken.sol";
import {ILaunchpadTokenDeployer} from "../../src/interfaces/ILaunchpadTokenDeployer.sol";
import {DirectLaunchFactory} from "../../src/DirectLaunchFactory.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/uniswap/IUniswapV3.sol";
import {PrelaunchForkBase} from "./PrelaunchForkBase.sol";

/// @notice Live V1.6 fork checks for CREATE2 salt binding, 0C0C vanity, main-token lock,
///         look-alike residual, and owner limits on locked LP and others' fees.
contract PrelaunchSaltLockForkTest is PrelaunchForkBase {
    INonfungiblePositionManager internal npm;

    function setUp() public {
        _forkLive();
        npm = INonfungiblePositionManager(NPM);
        assertEq(address(factory), FACTORY);
        assertEq(address(feeRouter), FEE_ROUTER);
        assertEq(factory.owner(), LIVE_OWNER);
        assertEq(feeRouter.owner(), LIVE_OWNER);
        assertEq(locker.owner(), LIVE_OWNER);
    }

    function test_Fork_LiveMainTokenStillUnset() public view {
        assertEq(feeRouter.mainToken(), address(0));
        assertFalse(feeRouter.mainTokenLocked());
        assertTrue(factory.isLaunchToken(LIVE_USDC_TOKEN));
        assertEq(factory.quoteOf(LIVE_USDC_TOKEN), USDC);
        assertTrue(LIVE_USDC_TOKEN != WOKB);
    }

    function test_Fork_Create2SaltBoundToSender() public {
        bytes32 salt = keccak256("s1-salt-bound");
        string memory name = "Salt Bound";
        string memory symbol = "SALT";

        uint256 creatorNonceBefore = factory.creatorNonce(creator);
        uint256 attackerNonceBefore = factory.creatorNonce(attacker);

        address creatorPredicted = factory.predictToken(creator, name, symbol, salt);
        address attackerPredicted = factory.predictToken(attacker, name, symbol, salt);
        assertTrue(creatorPredicted != attackerPredicted, "same salt, other sender, other address");
        assertEq(creatorPredicted.code.length, 0);
        assertEq(attackerPredicted.code.length, 0);

        bytes32 creatorDeploySalt = keccak256(abi.encode(creator, salt, creatorNonceBefore));
        bytes32 attackerDeploySalt = keccak256(abi.encode(attacker, salt, attackerNonceBefore));
        assertEq(tokenDeployer.predict(name, symbol, creatorDeploySalt), creatorPredicted);
        assertEq(tokenDeployer.predict(name, symbol, attackerDeploySalt), attackerPredicted);

        vm.prank(attacker);
        vm.expectRevert(ILaunchpadTokenDeployer.OnlyFactory.selector);
        tokenDeployer.deploy(name, symbol, creatorDeploySalt);

        uint256 fee = factory.launchFeeOKB();
        vm.prank(attacker);
        (address stolen,,) = factory.launch{value: fee}(name, symbol, "", attacker, 0, salt, 0);
        assertEq(stolen, attackerPredicted);
        assertTrue(stolen != creatorPredicted);
        assertEq(creatorPredicted.code.length, 0, "creator address still free");
        assertEq(factory.creatorNonce(attacker), attackerNonceBefore + 1);
        assertEq(factory.creatorNonce(creator), creatorNonceBefore);

        vm.prank(creator);
        (address launched,,) = factory.launch{value: fee}(name, symbol, "", creator, 0, salt, 0);
        assertEq(launched, creatorPredicted);
        assertTrue(factory.isLaunchToken(launched));
        assertEq(factory.creatorOf(launched), creator);
        assertEq(factory.creatorNonce(creator), creatorNonceBefore + 1);

        address nextPredicted = factory.predictToken(creator, name, symbol, salt);
        assertTrue(nextPredicted != launched, "nonce change yields a new address");
    }

    function test_Fork_SaltUsedWhenPredictedAddressOccupied() public {
        bytes32 salt = keccak256("s1-salt-used");
        string memory name = "Salt Used";
        string memory symbol = "SUSED";
        address predicted = factory.predictToken(creator, name, symbol, salt);

        vm.etch(predicted, hex"00");
        assertGt(predicted.code.length, 0);

        uint256 fee = factory.launchFeeOKB();
        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.SaltUsed.selector);
        factory.launch{value: fee}(name, symbol, "", creator, 0, salt, 0);
        assertFalse(factory.isLaunchToken(predicted));
    }

    function test_Fork_0c0cVanityMineAndLaunch() public {
        vm.pauseGasMetering();
        (bytes32 salt, address predicted) = _mine0c0cSalt(creator, "Vanity", "VNY");
        vm.resumeGasMetering();
        assertEq(factory.predictToken(creator, "Vanity", "VNY", salt), predicted);
        assertTrue(_endsWith0c0c(predicted));
        assertEq(uint16(uint160(predicted)), 0x0c0c);

        address attackerPredicted = factory.predictToken(attacker, "Vanity", "VNY", salt);
        assertTrue(attackerPredicted != predicted);
        assertTrue(!_endsWith0c0c(attackerPredicted) || attackerPredicted != predicted);

        uint256 fee = factory.launchFeeOKB();
        vm.prank(attacker);
        (address stolen,,) = factory.launch{value: fee}("Vanity", "VNY", "", attacker, 0, salt, 0);
        assertEq(stolen, attackerPredicted);
        assertTrue(stolen != predicted);
        assertEq(predicted.code.length, 0, "vanity address still free after other sender uses salt");

        vm.prank(creator);
        (address launched,,) = factory.launch{value: fee}("Vanity", "VNY", "", creator, 0, salt, 0);
        assertEq(launched, predicted);
        assertTrue(_endsWith0c0c(launched));
        assertEq(LaunchpadToken(launched).factory(), FACTORY);
        assertEq(npm.ownerOf(locker.positionOf(launched)), LP_LOCKER);
    }

    function test_Fork_FactoryDoesNotRequire0c0c() public {
        bytes32 salt = keccak256("s1-no-vanity");
        address predicted = factory.predictToken(creator, "Plain", "PLAIN", salt);
        if (_endsWith0c0c(predicted)) {
            salt = keccak256("s1-no-vanity-2");
            predicted = factory.predictToken(creator, "Plain", "PLAIN", salt);
        }
        assertTrue(!_endsWith0c0c(predicted), "chosen salt is not 0C0C");

        uint256 fee = factory.launchFeeOKB();
        vm.prank(creator);
        (address launched,,) = factory.launch{value: fee}("Plain", "PLAIN", "", creator, 0, salt, 0);
        assertEq(launched, predicted);
        assertTrue(!_endsWith0c0c(launched));
        assertTrue(factory.isLaunchToken(launched));
    }

    function test_Fork_SetAndLockMainTokenOwnerOnlyAndOnce() public {
        (address official,) = _launchOkb(creator, "Official Main", "OFFM", keccak256("s1-main-lock"), 0.3 ether);
        assertEq(factory.quoteOf(official), WOKB);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        feeRouter.setAndLockMainToken(official);

        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, creator));
        feeRouter.setAndLockMainToken(official);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.ZeroAddress.selector);
        feeRouter.setAndLockMainToken(address(0));

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.InvalidMainToken.selector);
        feeRouter.setAndLockMainToken(address(0x1234));

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.InvalidMainToken.selector);
        feeRouter.setAndLockMainToken(USDC);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.setAndLockMainToken(LIVE_USDC_TOKEN);

        vm.prank(attacker);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();

        vm.prank(LIVE_OWNER);
        feeRouter.setAndLockMainToken(official);
        assertEq(feeRouter.mainToken(), official);
        assertTrue(feeRouter.mainTokenLocked());

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(official);

        (address other,) = _launchOkb(creator, "Other Main", "OTHM", keccak256("s1-main-other"), 0.2 ether);
        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(other);
        assertEq(feeRouter.mainToken(), official);
        assertTrue(feeRouter.mainTokenLocked());
    }

    function test_Fork_LookAlikeTokenResidual() public {
        (address official,) = _launchOkb(creator, "Official", "OFF", keccak256("s1-look-1"), 0.3 ether);
        (address lookAlike,) = _launchOkb(attacker, "Official", "OFF", keccak256("s1-look-2"), 0.3 ether);
        assertTrue(official != lookAlike);
        assertEq(LaunchpadToken(official).name(), LaunchpadToken(lookAlike).name());
        assertEq(LaunchpadToken(official).symbol(), LaunchpadToken(lookAlike).symbol());
        assertTrue(factory.isLaunchToken(official));
        assertTrue(factory.isLaunchToken(lookAlike));
        assertEq(factory.quoteOf(lookAlike), WOKB);
        assertEq(factory.creatorOf(lookAlike), attacker);

        // Residual: setAndLockMainToken checks launch-token + WOKB quote, not name, symbol, or 0C0C.
        vm.prank(LIVE_OWNER);
        feeRouter.setAndLockMainToken(lookAlike);
        assertEq(feeRouter.mainToken(), lookAlike);
        assertTrue(feeRouter.mainTokenLocked());
        assertTrue(feeRouter.mainToken() != official);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(official);
        assertEq(feeRouter.mainToken(), lookAlike);
    }

    function test_Fork_OwnerKeyCannotMoveLpOrOthersFees() public {
        (address token, uint256 tokenId) = _launchOkb(creator, "Fee LP", "FEELP", keccak256("s1-owner-lp"), 0.4 ether);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
        (,,,,,,, uint128 liqBefore,,,,) = npm.positions(tokenId);
        assertGt(liqBefore, 0);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.safeTransferFrom(LP_LOCKER, LIVE_OWNER, tokenId);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 1 days
            })
        );

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId, recipient: LIVE_OWNER, amount0Max: type(uint128).max, amount1Max: type(uint128).max
            })
        );

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.burn(tokenId);

        _buyOkb(trader, token, 1 ether);
        _sellOkb(trader, token, IERC20(token).balanceOf(trader) / 2);
        vm.warp(block.timestamp + 90);
        vm.roll(block.number + 90);
        locker.collectFees(tokenId);

        uint256 creatorOwed = feeRouter.creatorFees(creator);
        uint256 treasuryOwed = feeRouter.treasuryFees();
        assertGt(creatorOwed, 0, "creator fees accrued");

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();
        assertEq(feeRouter.creatorFees(creator), creatorOwed);
        assertEq(feeRouter.creatorFees(LIVE_OWNER), 0);

        if (treasuryOwed > 0) {
            uint256 treasuryBefore = TREASURY.balance;
            uint256 ownerBefore = LIVE_OWNER.balance;
            vm.prank(LIVE_OWNER);
            feeRouter.claimTreasuryFees();
            assertEq(TREASURY.balance, treasuryBefore + treasuryOwed);
            assertEq(LIVE_OWNER.balance, ownerBefore);
            assertEq(feeRouter.treasuryFees(), 0);
        }

        uint256 creatorBefore = creator.balance;
        vm.prank(creator);
        feeRouter.claimCreatorFees();
        assertEq(creator.balance, creatorBefore + creatorOwed);
        assertEq(feeRouter.creatorFees(creator), 0);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(FACTORY, LP_LOCKER);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(TAX_ROUTER);

        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
        (,,,,,,, uint128 liqAfter,,,,) = npm.positions(tokenId);
        assertEq(liqAfter, liqBefore);
        assertEq(feeRouter.CREATOR_BPS(), 7000);
        assertEq(feeRouter.TREASURY_BPS(), 1000);
        assertEq(feeRouter.BUYBACK_BPS(), 2000);
        assertEq(feeRouter.platformTreasury(), TREASURY);
        assertEq(LaunchpadToken(token).MAX_SUPPLY(), 1_000_000_000 ether);
        assertLe(LaunchpadToken(token).totalSupply(), 1_000_000_000 ether);
        assertGt(LaunchpadToken(token).totalSupply(), 0);
    }

    function test_Fork_OwnerCannotTakeLiveQuotedCreatorFees() public {
        uint256 tokenId = locker.positionOf(LIVE_USDC_TOKEN);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.safeTransferFrom(LP_LOCKER, LIVE_OWNER, tokenId);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 1 days
            })
        );

        address recipient = factory.feeRecipientOf(LIVE_USDC_TOKEN);
        uint256 owed = feeRouter.creatorFeesQuote(recipient, USDC);
        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFeesQuote(USDC);
        assertEq(feeRouter.creatorFeesQuote(recipient, USDC), owed);
        assertEq(feeRouter.creatorFeesQuote(LIVE_OWNER, USDC), 0);

        uint256 treasuryQuote = feeRouter.treasuryFeesQuote(USDC);
        if (treasuryQuote > 0) {
            uint256 treasuryBefore = IERC20(USDC).balanceOf(TREASURY);
            uint256 ownerBefore = IERC20(USDC).balanceOf(LIVE_OWNER);
            vm.prank(LIVE_OWNER);
            feeRouter.claimTreasuryFeesQuote(USDC);
            assertEq(IERC20(USDC).balanceOf(TREASURY), treasuryBefore + treasuryQuote);
            assertEq(IERC20(USDC).balanceOf(LIVE_OWNER), ownerBefore);
        }

        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
        (,,,,,,, uint128 liq,,,,) = npm.positions(tokenId);
        assertGt(liq, 0);
    }

    function test_Fork_OwnerParkedFeeSwapStillRoutesToFeeRouter() public {
        (address token, uint256 tokenId) = _launchOkb(creator, "Park Fee", "PARK", keccak256("s1-park"), 0.3 ether);
        _buyOkb(trader, token, 0.8 ether);
        _sellOkb(trader, token, IERC20(token).balanceOf(trader) / 2);

        // Collect before the 60s TWAP window so token-side fees park instead of swapping.
        locker.collectFees(tokenId);
        uint256 parked = locker.pendingTokenFees(token);
        assertGt(parked, 0, "token-side fees parked");

        uint256 ownerTokBefore = IERC20(token).balanceOf(LIVE_OWNER);
        uint256 ownerOkbBefore = LIVE_OWNER.balance;
        uint256 creatorOwedBefore = feeRouter.creatorFees(creator);
        uint256 treasuryBefore = feeRouter.treasuryFees();
        uint256 buybackBefore = feeRouter.pendingBuybackOKB();

        vm.prank(LIVE_OWNER);
        locker.swapPendingTokenFees(token, parked, 1);

        assertEq(IERC20(token).balanceOf(LIVE_OWNER), ownerTokBefore);
        assertEq(LIVE_OWNER.balance, ownerOkbBefore);
        assertGe(feeRouter.creatorFees(creator), creatorOwedBefore);
        assertGe(feeRouter.treasuryFees(), treasuryBefore);
        assertGe(feeRouter.pendingBuybackOKB(), buybackBefore);
        assertLt(locker.pendingTokenFees(token), parked);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
    }
}
