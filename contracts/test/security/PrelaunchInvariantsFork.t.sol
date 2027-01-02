// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/uniswap/IUniswapV3.sol";
import {PrelaunchForkBase} from "./PrelaunchForkBase.sol";

interface INftApprovals {
    function approve(address to, uint256 tokenId) external;
    function setApprovalForAll(address operator, bool approved) external;
    function transferFrom(address from, address to, uint256 tokenId) external;
    function getApproved(uint256 tokenId) external view returns (address);
    function isApprovedForAll(address owner, address operator) external view returns (bool);
}

/// @notice Random buys, sells, collections, claims, buybacks and spoofed routes
///         against a live-fork OKB launch.
contract PrelaunchFeeHandler is PrelaunchForkBase {
    address public token;
    uint256 public tokenId;
    uint256 public claimedCreator;
    uint256 public claimedTreasury;
    uint256 public ghostCollects;
    uint256 public ghostBuys;
    uint256 public ghostSells;

    constructor() {
        _forkLive();
        (token, tokenId) = _launchOkb(creator, "Inv Fee", "INVF", keccak256("s1-inv-fee"), 0.5 ether);
    }

    function buy(uint96 raw) external {
        uint256 amount = bound(uint256(raw), 0.01 ether, 0.4 ether);
        if (trader.balance < amount + 0.05 ether) vm.deal(trader, 80 ether);
        try this.buyExternal(amount) {
            ghostBuys += 1;
        } catch {}
    }

    function buyExternal(uint256 amount) external {
        _buyOkb(trader, token, amount);
    }

    function sell(uint96 raw) external {
        uint256 bal = IERC20(token).balanceOf(trader);
        if (bal < 1e15) return;
        uint256 amount = bound(uint256(raw), 1e15, bal);
        try this.sellExternal(amount) {
            ghostSells += 1;
        } catch {}
    }

    function sellExternal(uint256 amount) external {
        _sellOkb(trader, token, amount);
    }

    function collect() external {
        vm.warp(block.timestamp + 70);
        vm.roll(block.number + 70);
        try locker.collectFees(tokenId) {
            ghostCollects += 1;
        } catch {}
    }

    function claimCreator() external {
        uint256 owed = feeRouter.creatorFees(creator);
        if (owed == 0) return;
        vm.prank(creator);
        try feeRouter.claimCreatorFees() {
            claimedCreator += owed;
        } catch {}
    }

    function claimTreasury() external {
        uint256 owed = feeRouter.treasuryFees();
        if (owed == 0) return;
        try feeRouter.claimTreasuryFees() {
            claimedTreasury += owed;
        } catch {}
    }

    function pokeBuyback() external {
        try feeRouter.pokeBuyback() {} catch {}
    }

    function spoofRoute(uint96 raw) external {
        uint256 amount = bound(uint256(raw), 1, 0.2 ether);
        vm.deal(attacker, attacker.balance + amount);
        vm.prank(attacker);
        try feeRouter.routeFee{value: amount}(token, creator) {} catch {}
    }

    function claimCreatorAsAttacker() external {
        vm.prank(attacker);
        try feeRouter.claimCreatorFees() {} catch {}
    }
}

/// @dev forge-config: default.invariant.runs = 64
/// @dev forge-config: default.invariant.depth = 32
/// @dev forge-config: default.invariant.fail-on-revert = false
contract PrelaunchFeeInvariantForkTest is StdInvariant, PrelaunchForkBase {
    PrelaunchFeeHandler internal handler;

    uint256 internal startCollected;
    uint256 internal startCreatorHeld;
    uint256 internal startTreasuryHeld;
    uint256 internal startBuybackHeld;
    uint256 internal startCreatorAccrued;
    uint256 internal startTreasuryAccrued;
    uint256 internal startBuybackSpent;
    uint256 internal startBuybackRewards;
    uint256 internal startQuoteConverted;

    function setUp() public {
        handler = new PrelaunchFeeHandler();
        feeRouter = handler.feeRouter();
        locker = handler.locker();
        factory = handler.factory();

        startCollected = feeRouter.totalFeesCollected();
        startCreatorHeld = feeRouter.creatorFees(handler.creator());
        startTreasuryHeld = feeRouter.treasuryFees();
        startBuybackHeld = feeRouter.pendingBuybackOKB();
        startCreatorAccrued = feeRouter.totalCreatorFeesAccrued();
        startTreasuryAccrued = feeRouter.totalTreasuryFeesAccrued();
        startBuybackSpent = feeRouter.totalOkbSpentOnBuybacks();
        startBuybackRewards = feeRouter.totalBuybackCallerRewardsPaid();
        startQuoteConverted = feeRouter.totalQuoteOkbConverted();

        bytes4[] memory selectors = new bytes4[](9);
        selectors[0] = PrelaunchFeeHandler.buy.selector;
        selectors[1] = PrelaunchFeeHandler.sell.selector;
        selectors[2] = PrelaunchFeeHandler.collect.selector;
        selectors[3] = PrelaunchFeeHandler.claimCreator.selector;
        selectors[4] = PrelaunchFeeHandler.claimTreasury.selector;
        selectors[5] = PrelaunchFeeHandler.pokeBuyback.selector;
        selectors[6] = PrelaunchFeeHandler.spoofRoute.selector;
        selectors[7] = PrelaunchFeeHandler.claimCreatorAsAttacker.selector;
        selectors[8] = PrelaunchFeeHandler.collect.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    function invariant_FeesInEqualFeesOut() public view {
        uint256 collected = feeRouter.totalFeesCollected() - startCollected;
        uint256 creatorAccrued = feeRouter.totalCreatorFeesAccrued() - startCreatorAccrued;
        uint256 treasuryAccrued = feeRouter.totalTreasuryFeesAccrued() - startTreasuryAccrued;

        uint256 buybackHeld = feeRouter.pendingBuybackOKB();
        uint256 buybackSpent = feeRouter.totalOkbSpentOnBuybacks() - startBuybackSpent;
        uint256 buybackRewards = feeRouter.totalBuybackCallerRewardsPaid() - startBuybackRewards;
        uint256 quoteConverted = feeRouter.totalQuoteOkbConverted() - startQuoteConverted;

        // Native OKB that entered routeFee must equal creator + treasury + buyback credits.
        // Buyback credits still held, already swapped, or paid as caller rewards.
        // Quote conversions add OKB to pending buyback without increasing totalFeesCollected.
        uint256 buybackFromNativeFees;
        if (buybackHeld + buybackSpent + buybackRewards >= startBuybackHeld + quoteConverted) {
            buybackFromNativeFees = buybackHeld + buybackSpent + buybackRewards - startBuybackHeld - quoteConverted;
        }

        assertEq(creatorAccrued + treasuryAccrued + buybackFromNativeFees, collected);

        uint256 creatorHeld = feeRouter.creatorFees(handler.creator());
        uint256 treasuryHeld = feeRouter.treasuryFees();
        assertEq(startCreatorHeld + creatorAccrued, creatorHeld + handler.claimedCreator());
        assertEq(startTreasuryHeld + treasuryAccrued, treasuryHeld + handler.claimedTreasury());

        assertEq(
            creatorHeld + treasuryHeld + buybackHeld + handler.claimedCreator() + handler.claimedTreasury()
                + buybackSpent + buybackRewards,
            startCreatorHeld + startTreasuryHeld + startBuybackHeld + collected + quoteConverted
        );

        assertGe(address(feeRouter).balance, creatorHeld + treasuryHeld + buybackHeld);
        assertLe(treasuryAccrued, collected);
        assertLe(buybackFromNativeFees, collected);
        if (collected > 0) {
            assertLe(treasuryAccrued, (collected * feeRouter.TREASURY_BPS()) / feeRouter.BPS_DENOMINATOR() + 1);
        }
    }

    /// @notice Deterministic path so the fee invariant is not vacuous if handler collects all revert.
    function test_Fork_CollectRoutesSplitFees() public {
        uint256 tokenId = handler.tokenId();
        uint256 collectedBefore = feeRouter.totalFeesCollected();
        uint256 creatorBefore = feeRouter.creatorFees(handler.creator());
        uint256 treasuryBefore = feeRouter.treasuryFees();
        uint256 buybackBefore = feeRouter.pendingBuybackOKB();

        vm.deal(handler.trader(), 5 ether);
        handler.buyExternal(0.4 ether);
        vm.warp(block.timestamp + 90);
        vm.roll(block.number + 90);
        locker.collectFees(tokenId);

        uint256 collected = feeRouter.totalFeesCollected() - collectedBefore;
        assertGt(collected, 0, "collect routed fees");
        uint256 creatorDelta = feeRouter.creatorFees(handler.creator()) - creatorBefore;
        uint256 treasuryDelta = feeRouter.treasuryFees() - treasuryBefore;
        uint256 buybackDelta = feeRouter.pendingBuybackOKB() - buybackBefore;
        assertEq(creatorDelta + treasuryDelta + buybackDelta, collected);
        (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(collected);
        assertEq(creatorDelta, c);
        assertEq(treasuryDelta, t);
        assertEq(buybackDelta, b);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(tokenId), LP_LOCKER);
    }
}

/// @notice Trades, collects, warps and steal attempts against a locked live-fork LP.
contract PrelaunchLpHandler is PrelaunchForkBase {
    address public token;
    uint256 public tokenId;
    uint128 public lockedLiquidity;
    uint256 public liveUsdcId;
    uint256 public liveDivId;
    uint256 public liveTaxId;
    uint128 public liveUsdcLiq;
    uint128 public liveDivLiq;
    uint128 public liveTaxLiq;

    constructor() {
        _forkLive();
        (token, tokenId) = _launchOkb(creator, "Inv LP", "INVLP", keccak256("s1-inv-lp"), 0.3 ether);
        (,,,,,,, lockedLiquidity,,,,) = INonfungiblePositionManager(NPM).positions(tokenId);

        liveUsdcId = locker.positionOf(LIVE_USDC_TOKEN);
        liveDivId = locker.positionOf(LIVE_DIV_TOKEN);
        liveTaxId = locker.positionOf(LIVE_TAX_TOKEN);
        (,,,,,,, liveUsdcLiq,,,,) = INonfungiblePositionManager(NPM).positions(liveUsdcId);
        (,,,,,,, liveDivLiq,,,,) = INonfungiblePositionManager(NPM).positions(liveDivId);
        (,,,,,,, liveTaxLiq,,,,) = INonfungiblePositionManager(NPM).positions(liveTaxId);
    }

    function trade(uint96 raw) external {
        uint256 amount = bound(uint256(raw), 0.01 ether, 0.3 ether);
        if (trader.balance < amount + 0.05 ether) vm.deal(trader, 80 ether);
        try this.buyExternal(amount) {} catch {}
        uint256 bal = IERC20(token).balanceOf(trader);
        if (bal > 1e15) {
            try this.sellExternal(bal / 3) {} catch {}
        }
    }

    function buyExternal(uint256 amount) external {
        _buyOkb(trader, token, amount);
    }

    function sellExternal(uint256 amount) external {
        _sellOkb(trader, token, amount);
    }

    function collect() external {
        vm.warp(block.timestamp + 80);
        vm.roll(block.number + 80);
        try locker.collectFees(tokenId) {} catch {}
    }

    function warpForward(uint32 dt) external {
        vm.warp(block.timestamp + bound(uint256(dt), 1, 30 days));
        vm.roll(block.number + 1);
    }

    function trySteal(uint8 who) external {
        address actor = who % 3 == 0 ? LIVE_OWNER : (who % 3 == 1 ? creator : attacker);
        _stealPosition(actor, tokenId);
        _stealPosition(actor, liveUsdcId);
        _stealPosition(actor, liveDivId);
        _stealPosition(actor, liveTaxId);
    }

    function tryCollectAsStranger(uint8 who) external {
        address actor = who % 3 == 0 ? LIVE_OWNER : (who % 3 == 1 ? creator : attacker);
        vm.prank(actor);
        try INonfungiblePositionManager(NPM).collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: actor,
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        ) {} catch {}
    }

    function _stealPosition(address actor, uint256 id) internal {
        if (id == 0) return;
        INonfungiblePositionManager npm = INonfungiblePositionManager(NPM);
        INftApprovals nft = INftApprovals(NPM);

        vm.prank(actor);
        try npm.safeTransferFrom(LP_LOCKER, actor, id) {} catch {}

        vm.prank(actor);
        try nft.transferFrom(LP_LOCKER, actor, id) {} catch {}

        vm.prank(actor);
        try nft.approve(actor, id) {} catch {}

        vm.prank(actor);
        try nft.setApprovalForAll(actor, true) {} catch {}

        vm.prank(actor);
        try npm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: id,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 1 days
            })
        ) {} catch {}

        vm.prank(actor);
        try npm.burn(id) {} catch {}

        vm.prank(actor);
        try locker.lockPosition(token, id) {} catch {}
    }
}

/// @dev forge-config: default.invariant.runs = 64
/// @dev forge-config: default.invariant.depth = 32
/// @dev forge-config: default.invariant.fail-on-revert = false
contract PrelaunchLpLockInvariantForkTest is StdInvariant, PrelaunchForkBase {
    PrelaunchLpHandler internal handler;

    function setUp() public {
        handler = new PrelaunchLpHandler();
        locker = handler.locker();

        bytes4[] memory selectors = new bytes4[](5);
        selectors[0] = PrelaunchLpHandler.trade.selector;
        selectors[1] = PrelaunchLpHandler.collect.selector;
        selectors[2] = PrelaunchLpHandler.warpForward.selector;
        selectors[3] = PrelaunchLpHandler.trySteal.selector;
        selectors[4] = PrelaunchLpHandler.tryCollectAsStranger.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    function invariant_LpNeverReleased() public view {
        _assertLocked(handler.tokenId(), handler.lockedLiquidity(), handler.token());
        _assertLocked(handler.liveUsdcId(), handler.liveUsdcLiq(), LIVE_USDC_TOKEN);
        _assertLocked(handler.liveDivId(), handler.liveDivLiq(), LIVE_DIV_TOKEN);
        _assertLocked(handler.liveTaxId(), handler.liveTaxLiq(), LIVE_TAX_TOKEN);
    }

    function _assertLocked(uint256 tokenId, uint128 expectedLiq, address token) internal view {
        INonfungiblePositionManager npm = INonfungiblePositionManager(NPM);
        INftApprovals nft = INftApprovals(NPM);
        assertEq(npm.ownerOf(tokenId), LP_LOCKER);
        assertEq(locker.positionOf(token), tokenId);
        (,,,,,,, uint128 liq,,,,) = npm.positions(tokenId);
        assertEq(liq, expectedLiq);
        assertGt(liq, 0);
        assertEq(nft.getApproved(tokenId), address(0));
        assertFalse(nft.isApprovedForAll(LP_LOCKER, LIVE_OWNER));
        assertFalse(nft.isApprovedForAll(LP_LOCKER, creator));
        assertFalse(nft.isApprovedForAll(LP_LOCKER, attacker));
    }

    /// @notice Deterministic steal attempts by owner, creator and stranger must fail.
    function test_Fork_StealAttemptsLeaveLpLocked() public {
        uint256 tokenId = handler.tokenId();
        uint128 locked = handler.lockedLiquidity();
        handler.trySteal(0);
        handler.trySteal(1);
        handler.trySteal(2);
        vm.warp(block.timestamp + 365 days);
        _assertLocked(tokenId, locked, handler.token());
        _assertLocked(handler.liveUsdcId(), handler.liveUsdcLiq(), LIVE_USDC_TOKEN);
        _assertLocked(handler.liveDivId(), handler.liveDivLiq(), LIVE_DIV_TOKEN);
        _assertLocked(handler.liveTaxId(), handler.liveTaxLiq(), LIVE_TAX_TOKEN);
    }
}
