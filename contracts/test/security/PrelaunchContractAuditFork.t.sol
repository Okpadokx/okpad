// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {FeeRouter} from "../../src/FeeRouter.sol";
import {HolderDividendPool} from "../../src/HolderDividendPool.sol";
import {LaunchpadToken} from "../../src/LaunchpadToken.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/uniswap/IUniswapV3.sol";
import {
    PrelaunchForkBase,
    ReenterCreatorClaim,
    ReenterBuyback,
    ReenterDividendClaim,
    GasBurner,
    FeeOnTransferQuote
} from "./PrelaunchForkBase.sol";

interface IBurnMapTake {
    function take(uint16 tile, address coin, uint256 maxPrice, uint256 minCoinsOut, uint256 deadline) external payable;
}

/// @notice Live V1.6 fork checks for the pre-launch contract review.
contract PrelaunchContractAuditForkTest is PrelaunchForkBase {
    function setUp() public {
        _forkLive();
    }

    function test_Fork_LiveWiringAndOwner() public view {
        assertEq(factory.tokenCount() >= 3, true);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(locker.positionOf(LIVE_USDC_TOKEN)), LP_LOCKER);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(locker.positionOf(LIVE_DIV_TOKEN)), LP_LOCKER);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(locker.positionOf(LIVE_TAX_TOKEN)), LP_LOCKER);
        assertEq(feeRouter.mainToken(), address(0));
        assertFalse(feeRouter.mainTokenLocked());
        assertTrue(feeRouter.quoteRoutesLocked());
    }

    function test_Fork_BuybackSandwichAndMinOut() public {
        (address token,) = _launchOkb(creator, "Buyback Main", "BBM", keccak256("s1-bb-1"), 1 ether);
        vm.prank(LIVE_OWNER);
        feeRouter.setAndLockMainToken(token);

        _buildTwap(token, 7);

        vm.deal(LP_LOCKER, 5 ether);
        vm.prank(LP_LOCKER);
        feeRouter.routeFee{value: 5 ether}(token, creator);
        assertGe(feeRouter.pendingBuybackOKB(), feeRouter.minBuybackOkb());

        (bool ready,,) = feeRouter.canPokeBuyback();
        assertTrue(ready, "buyback ready after TWAP");

        uint256 pendingBefore = feeRouter.pendingBuybackOKB();
        uint256 deadBefore = IERC20(token).balanceOf(feeRouter.BURN_ADDRESS());
        vm.prank(keeper);
        (uint256 okbSpent, uint256 tokensBurned, uint256 reward) = feeRouter.pokeBuyback();
        assertGt(okbSpent, 0);
        assertGt(tokensBurned, 0);
        assertEq(IERC20(token).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + tokensBurned);
        assertEq(feeRouter.pendingBuybackOKB(), pendingBefore - okbSpent - reward);
        assertLe(reward, feeRouter.buybackCallerReward());
        assertLe(reward, (okbSpent * feeRouter.buybackCallerRewardMaxBps()) / 10_000);
        assertLe(reward, feeRouter.MAX_CALLER_REWARD_OKB_BOUND());

        vm.warp(block.timestamp + feeRouter.buybackCooldown());
        vm.roll(block.number + 900);
        _buyOkb(attacker, token, 25 ether);
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        feeRouter.pokeBuyback();
    }

    function test_Fork_PokeBuybackCallerRewardCaps() public {
        vm.prank(attacker);
        vm.expectRevert();
        feeRouter.setBuybackCallerReward(0.00005 ether, 50);

        vm.startPrank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        feeRouter.setBuybackCallerReward(0.01 ether + 1, 50);
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        feeRouter.setBuybackCallerReward(0.00005 ether, 201);
        vm.stopPrank();

        (address token,) = _launchOkb(creator, "Reward Main", "RWD", keccak256("s1-bb-2"), 1 ether);
        vm.prank(LIVE_OWNER);
        feeRouter.setAndLockMainToken(token);
        _buildTwap(token, 7);

        vm.deal(LP_LOCKER, 5 ether);
        vm.prank(LP_LOCKER);
        feeRouter.routeFee{value: 5 ether}(token, creator);

        ReenterBuyback caller = new ReenterBuyback(feeRouter);
        vm.deal(address(caller), 0);
        uint256 beforeBal = address(caller).balance;
        vm.prank(address(caller));
        (, uint256 burned, uint256 reward) = feeRouter.pokeBuyback();
        assertGt(burned, 0);
        assertEq(caller.hits(), 1, "reward paid once");
        assertEq(address(caller).balance, beforeBal + reward);
        assertLe(reward, 0.01 ether);
    }

    function test_Fork_DividendLateBuySellDoesNotCaptureRound() public {
        (address token,, address poolAddr) = _launchDiv(creator, keccak256("s1-div-1"));
        HolderDividendPool pool = HolderDividendPool(payable(poolAddr));

        _buyOkb(trader, token, 2 ether);
        vm.warp(block.timestamp + 200);
        vm.roll(block.number + 200);
        _sellOkb(trader, token, IERC20(token).balanceOf(trader) / 4);
        _buyOkb(trader, token, 0.4 ether);

        vm.warp(block.timestamp + 150);
        vm.roll(block.number + 150);
        pool.syncRewards{gas: 3_000_000}();

        uint256 honestPending = pool.pendingRewards(trader);
        assertGt(honestPending, 0, "holder who stayed through the round earned a share");

        uint256 attackerOkbBefore = attacker.balance;
        uint256 bought = _buyOkb(attacker, token, 8 ether);
        uint256 latePending = pool.pendingRewards(attacker);
        _sellOkb(attacker, token, bought);
        int256 attackerDelta = int256(attacker.balance) - int256(attackerOkbBefore);

        assertEq(latePending, 0, "late buyer has no claim on the closed round");
        assertLt(attackerDelta, 0, "late buy then sell loses the pool fee");
        assertEq(pool.pendingRewards(trader), honestPending, "late round-trip does not cut the holder share");

        uint256 attackerBefore2 = attacker.balance;
        uint256 bag = _buyOkb(attacker, token, 8 ether);
        vm.warp(block.timestamp + 1);
        vm.roll(block.number + 1);
        pool.syncRewards{gas: 3_000_000}();
        uint256 oneSecondShare = pool.pendingRewards(attacker);
        _sellOkb(attacker, token, bag);
        int256 roundTrip = int256(attacker.balance) - int256(attackerBefore2);
        assertLt(roundTrip, 0, "1s hold cannot pay for the 1% pool fee");
        assertLt(oneSecondShare, honestPending, "1s of weight is far below a full-round holder");
    }

    function test_Fork_ReentrancyOnClaimsBuybackTaxAndDividends() public {
        (address token,) = _launchOkb(creator, "Reenter", "RNT", keccak256("s1-re-1"), 0.5 ether);
        _buyOkb(trader, token, 1 ether);
        vm.warp(block.timestamp + 120);
        locker.collectFees(locker.positionOf(token));

        ReenterCreatorClaim claimer = new ReenterCreatorClaim(feeRouter);
        vm.deal(address(claimer), 1 ether);
        (address token2,) = _launchOkb(address(claimer), "Reenter2", "RNT2", keccak256("s1-re-2"), 0.2 ether);
        _buyOkb(trader, token2, 1 ether);
        vm.warp(block.timestamp + 120);
        locker.collectFees(locker.positionOf(token2));
        uint256 owed = feeRouter.creatorFees(address(claimer));
        assertGt(owed, 0);
        vm.prank(address(claimer));
        feeRouter.claimCreatorFees();
        assertEq(claimer.hits(), 1);
        assertEq(feeRouter.creatorFees(address(claimer)), 0);
        vm.prank(address(claimer));
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        (address taxTok,,) = factory.launchQuoted{value: factory.launchFeeOKB()}(
            "Tax Re", "TXR", "", creator, 0, keccak256("s1-re-tax"), 0, WOKB, 200, 0
        );
        uint256 bought = _buyOkb(trader, taxTok, 0.3 ether);
        vm.startPrank(trader);
        IERC20(taxTok).approve(TAX_ROUTER, bought);
        taxRouter.sellForQuote(taxTok, bought / 2, 1);
        vm.stopPrank();

        (address divTok,, address poolAddr) = _launchDiv(creator, keccak256("s1-re-div"));
        HolderDividendPool pool = HolderDividendPool(payable(poolAddr));
        ReenterDividendClaim holder = new ReenterDividendClaim();
        holder.setPool(pool);
        vm.deal(address(holder), 3 ether);
        _buyOkb(address(holder), divTok, 1 ether);
        _buyOkb(trader, divTok, 1 ether);
        vm.warp(block.timestamp + 320);
        vm.roll(block.number + 320);
        pool.syncRewards{gas: 3_000_000}();
        if (pool.pendingRewards(address(holder)) > 0) {
            vm.prank(address(holder));
            pool.claim();
            assertEq(holder.hits(), 1);
        }
    }

    function test_Fork_RoundingDustAndFeeConservation() public {
        (address token,) = _launchOkb(creator, "Dust", "DST", keccak256("s1-dust"), 0);
        uint256[6] memory amounts = [uint256(1), 2, 3, 9, 10, 11];
        for (uint256 i = 0; i < amounts.length; i++) {
            uint256 amount = amounts[i];
            (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amount);
            assertEq(c + t + b, amount);
            uint256 creatorBefore = feeRouter.creatorFees(creator);
            uint256 treasuryBefore = feeRouter.treasuryFees();
            uint256 buybackBefore = feeRouter.pendingBuybackOKB();
            vm.deal(LP_LOCKER, amount);
            vm.prank(LP_LOCKER);
            feeRouter.routeFee{value: amount}(token, creator);
            assertEq(feeRouter.creatorFees(creator), creatorBefore + c);
            assertEq(feeRouter.treasuryFees(), treasuryBefore + t);
            assertEq(feeRouter.pendingBuybackOKB(), buybackBefore + b);
        }
    }

    function test_Fork_FeesCannotBeClaimedTwiceOrByWrongAccount() public {
        (address token,) = _launchOkb(creator, "Claim", "CLM", keccak256("s1-claim"), 0.4 ether);
        _buyOkb(trader, token, 1.5 ether);
        vm.warp(block.timestamp + 90);
        locker.collectFees(locker.positionOf(token));

        uint256 owed = feeRouter.creatorFees(creator);
        assertGt(owed, 0);

        vm.prank(attacker);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        uint256 creatorBefore = creator.balance;
        vm.prank(creator);
        feeRouter.claimCreatorFees();
        assertEq(creator.balance, creatorBefore + owed);
        vm.prank(creator);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        uint256 treasuryOwed = feeRouter.treasuryFees();
        if (treasuryOwed > 0) {
            uint256 treasuryBefore = TREASURY.balance;
            vm.prank(attacker);
            feeRouter.claimTreasuryFees();
            assertEq(TREASURY.balance, treasuryBefore + treasuryOwed);
            vm.expectRevert(FeeRouter.NothingToClaim.selector);
            feeRouter.claimTreasuryFees();
        }
    }

    function test_Fork_LpLockCannotBeWithdrawnEarly() public {
        (address token, uint256 tokenId) = _launchOkb(creator, "Lock", "LCK", keccak256("s1-lock"), 0.2 ether);
        INonfungiblePositionManager npm = INonfungiblePositionManager(NPM);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        npm.safeTransferFrom(LP_LOCKER, LIVE_OWNER, tokenId);

        vm.prank(creator);
        vm.expectRevert();
        npm.safeTransferFrom(LP_LOCKER, creator, tokenId);

        vm.prank(attacker);
        vm.expectRevert();
        npm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 60
            })
        );

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        locker.lockPosition(token, tokenId);

        vm.warp(block.timestamp + 365 days);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
        (,,,,,,, uint128 liq,,,,) = npm.positions(tokenId);
        assertGt(liq, 0);
    }

    function test_Fork_SetAndLockMainTokenOwnerOnceAndLookAlike() public {
        (address official,) = _launchOkb(creator, "Official", "OFF", keccak256("s1-main-1"), 0.3 ether);
        (address lookAlike,) = _launchOkb(attacker, "Official", "OFF", keccak256("s1-main-2"), 0.3 ether);
        assertTrue(official != lookAlike);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        feeRouter.setAndLockMainToken(official);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.InvalidMainToken.selector);
        feeRouter.setAndLockMainToken(address(0x1234));

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.setAndLockMainToken(LIVE_USDC_TOKEN);

        vm.prank(LIVE_OWNER);
        feeRouter.setAndLockMainToken(lookAlike);
        assertEq(feeRouter.mainToken(), lookAlike);
        assertTrue(feeRouter.mainTokenLocked());

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(official);
    }

    function test_Fork_FeeOnTransferQuoteProbe() public {
        FeeOnTransferQuote fot = new FeeOnTransferQuote(18, 100);
        fot.mint(creator, 1_000_000 ether);

        vm.prank(LIVE_OWNER);
        factory.setQuote(address(fot), true, 18, 32 ether, 100 ether, 200 ether);

        vm.startPrank(creator);
        fot.approve(FACTORY, 10 ether);
        try factory.launchQuoted{value: factory.launchFeeOKB()}(
            "FoT", "FOT", "", creator, 0, keccak256("s1-fot"), 0, address(fot), 0, 10 ether
        ) {
            revert("fee-on-transfer quoted buy launch should fail");
        } catch {}
        vm.stopPrank();

        // A no-buy launch against the same fee-on-transfer quote is the remaining path to record.
        vm.prank(creator);
        try factory.launchQuoted{value: factory.launchFeeOKB()}(
            "FoT2", "FOT2", "", creator, 0, keccak256("s1-fot-nobuy"), 0, address(fot), 0, 0
        ) returns (address token, uint256, uint256) {
            assertTrue(factory.isLaunchToken(token));
        } catch {}
    }

    function test_Fork_LoopsStayBoundedAndCollectStillWorks() public {
        (address token,, address poolAddr) = _launchDiv(creator, keccak256("s1-loop"));
        HolderDividendPool pool = HolderDividendPool(payable(poolAddr));
        _buyOkb(trader, token, 1 ether);
        vm.warp(block.timestamp + 320);
        pool.syncRewards{gas: 3_000_000}();

        address[] memory users = new address[](80);
        for (uint256 i = 0; i < users.length; i++) {
            users[i] = address(uint160(0x1000 + i));
        }
        uint256 gasBefore = gasleft();
        pool.batchClaimFor(users);
        uint256 used = gasBefore - gasleft();
        assertLt(used, 8_000_000, "caller-bounded batch stays within a block");

        GasBurner burner = new GasBurner();
        vm.deal(address(burner), 1 ether);
        (address plain,) = _launchOkb(address(burner), "Gas", "GAS", keccak256("s1-gas"), 0.3 ether);
        _buyOkb(trader, plain, 0.8 ether);
        vm.warp(block.timestamp + 90);
        locker.collectFees(locker.positionOf(plain));
        uint256 owed = feeRouter.creatorFees(address(burner));
        if (owed > 0) {
            vm.prank(address(burner));
            try feeRouter.claimCreatorFees() {} catch {}
        }
        _buyOkb(trader, plain, 0.2 ether);
        vm.warp(block.timestamp + 90);
        locker.collectFees(locker.positionOf(plain));
    }

    function test_Fork_OwnerKeyCannotMoveLpOrFees() public {
        uint256 tokenId = locker.positionOf(LIVE_DIV_TOKEN);
        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).safeTransferFrom(LP_LOCKER, LIVE_OWNER, tokenId);

        vm.prank(LIVE_OWNER);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        feeRouter.setWiring(FACTORY, LP_LOCKER);

        vm.prank(LIVE_OWNER);
        vm.expectRevert();
        factory.setLaunchFeeOKB(1 ether + 1);

        assertEq(feeRouter.CREATOR_BPS(), 7000);
        assertEq(feeRouter.TREASURY_BPS(), 1000);
        assertEq(feeRouter.BUYBACK_BPS(), 2000);
        assertLe(LaunchpadToken(LIVE_DIV_TOKEN).totalSupply(), 1_000_000_000 ether);
        assertGt(LaunchpadToken(LIVE_DIV_TOKEN).totalSupply(), 0);
    }

    function test_Fork_BurnMapMinOutAndNoCustody() public {
        assertGt(BURN_MAP.code.length, 0);
        uint256 mapBal = BURN_MAP.balance;
        vm.deal(attacker, 1 ether);
        vm.prank(attacker);
        vm.expectRevert();
        IBurnMapTake(BURN_MAP).take{value: 0.005 ether}(0, LIVE_TAX_TOKEN, 0.005 ether, type(uint256).max, block.timestamp + 60);
        assertEq(BURN_MAP.balance, mapBal);
    }
}
