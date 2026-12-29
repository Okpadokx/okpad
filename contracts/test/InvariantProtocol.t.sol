// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {INonfungiblePositionManager} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Fee recipient that unconditionally rejects native OKB transfers while accepting ERC-20 transfers.
contract RevertingFeeRecipient {
    receive() external payable {
        revert("RevertingFeeRecipient: native rejected");
    }

    function tryClaimNative(FeeRouter router) external returns (bool ok) {
        try router.claimCreatorFees() {
            return true;
        } catch {
            return false;
        }
    }

    function claimQuote(FeeRouter router, address quote) external {
        router.claimCreatorFeesQuote(quote);
    }
}

/// @notice Stateful invariant handler driving randomized multi-actor sequences across
///         FeeRouter, HolderDividendPool, TaxRouter, DirectLaunchFactory, and LpLocker.
contract ProtocolInvariantHandler is Test {
    uint256 internal constant MAX_DYNAMIC_LAUNCHES = 8;

    DirectLaunchFactory public immutable factory;
    FeeRouter public immutable feeRouter;
    LpLocker public immutable lpLocker;
    TaxRouter public immutable taxRouter;
    HolderDividendPool public immutable nativeDivPool;
    HolderDividendPool public immutable quoteDivPool;
    MockWOKB public immutable wokb;
    MockQuoteERC20 public immutable quoteToken;
    MockPositionManager public immutable npm;
    MockSwapRouter public immutable swapRouter;
    RevertingFeeRecipient public immutable revertingRecipient;

    address public immutable treasury;
    address public immutable creatorA;
    address public immutable creatorB;
    address[4] public stakers;

    address public immutable nativeTokenNormal;
    address public immutable nativeTokenReverting;
    address public immutable nativeTokenDividend;
    address public immutable quoteTokenDividend;
    address public immutable quoteTokenReverting;

    address[] public allLaunchedTokens;
    uint256[] public allLockedPositions;
    address[] public nativeTokens;
    address[] public quoteTokens;
    address[] public allRecipients;

    // Ghost accounting for FeeRouter conservation and solvency
    uint256 public ghostNativeRouted;
    uint256 public ghostQuoteRouted;
    uint256 public ghostCreatorNativeClaimed;
    uint256 public ghostCreatorQuoteClaimed;
    uint256 public ghostTreasuryNativeClaimed;
    uint256 public ghostTreasuryQuoteClaimed;
    uint256 public ghostRevertingNativeAccrued;
    uint256 public ghostRevertingClaimAttempts;
    uint256 public ghostRevertingClaimSucceeded;
    bool public ghostSplitConservationViolated;

    // Ghost accounting for HolderDividendPool
    uint256 public ghostNativeDivClaimed;
    uint256 public ghostQuoteDivClaimed;
    bool public ghostSameBlockUnstakeSucceeded;

    // Ghost accounting for TaxRouter fee cap
    bool public ghostTaxCapViolated;
    bool public ghostOverCapLaunchSucceeded;
    uint256 public ghostTaxedSwapsExecuted;

    // Ghost accounting for LpLocker immutability
    bool public ghostLpWithdrawn;
    uint256 public ghostLpAttackAttempts;

    uint256 internal dynamicLaunchCount;
    uint256 internal saltCounter;

    constructor(
        DirectLaunchFactory factory_,
        FeeRouter feeRouter_,
        LpLocker lpLocker_,
        TaxRouter taxRouter_,
        HolderDividendPool nativeDivPool_,
        HolderDividendPool quoteDivPool_,
        MockWOKB wokb_,
        MockQuoteERC20 quoteToken_,
        MockPositionManager npm_,
        MockSwapRouter swapRouter_,
        RevertingFeeRecipient revertingRecipient_,
        address treasury_,
        address creatorA_,
        address creatorB_,
        address[4] memory stakers_,
        address[5] memory initialTokens_,
        uint256[5] memory initialPositions_
    ) {
        factory = factory_;
        feeRouter = feeRouter_;
        lpLocker = lpLocker_;
        taxRouter = taxRouter_;
        nativeDivPool = nativeDivPool_;
        quoteDivPool = quoteDivPool_;
        wokb = wokb_;
        quoteToken = quoteToken_;
        npm = npm_;
        swapRouter = swapRouter_;
        revertingRecipient = revertingRecipient_;
        treasury = treasury_;
        creatorA = creatorA_;
        creatorB = creatorB_;
        stakers = stakers_;

        nativeTokenNormal = initialTokens_[0];
        nativeTokenReverting = initialTokens_[1];
        nativeTokenDividend = initialTokens_[2];
        quoteTokenDividend = initialTokens_[3];
        quoteTokenReverting = initialTokens_[4];

        for (uint256 i = 0; i < 5; i++) {
            allLaunchedTokens.push(initialTokens_[i]);
            allLockedPositions.push(initialPositions_[i]);
        }

        nativeTokens.push(nativeTokenNormal);
        nativeTokens.push(nativeTokenReverting);
        nativeTokens.push(nativeTokenDividend);

        quoteTokens.push(quoteTokenDividend);
        quoteTokens.push(quoteTokenReverting);

        allRecipients.push(creatorA);
        allRecipients.push(creatorB);
        allRecipients.push(address(revertingRecipient));
        allRecipients.push(address(nativeDivPool));
        allRecipients.push(address(quoteDivPool));
    }

    // -------------------------------------------------------------------------
    // 1. FeeRouter accruals & claims (including reverting recipient)
    // -------------------------------------------------------------------------

    function accrueNativeFee(uint256 tokenSeed, uint96 rawAmount) external {
        uint256 fee = bound(uint256(rawAmount), 1, 25 ether);
        address token = nativeTokens[tokenSeed % nativeTokens.length];
        address recipient = factory.feeRecipientOf(token);

        uint256 creatorBefore = feeRouter.creatorFees(recipient);
        uint256 treasuryBefore = feeRouter.treasuryFees();
        uint256 buybackBefore = feeRouter.pendingBuybackOKB();

        vm.deal(address(lpLocker), address(lpLocker).balance + fee);
        vm.prank(address(lpLocker));
        feeRouter.routeFee{value: fee}(token, recipient);

        uint256 cDelta = feeRouter.creatorFees(recipient) - creatorBefore;
        uint256 tDelta = feeRouter.treasuryFees() - treasuryBefore;
        uint256 bDelta = feeRouter.pendingBuybackOKB() - buybackBefore;

        if (cDelta + tDelta + bDelta != fee) {
            ghostSplitConservationViolated = true;
        }
        if (tDelta != (fee * 1000) / 10_000 || bDelta != (fee * 2000) / 10_000) {
            ghostSplitConservationViolated = true;
        }

        ghostNativeRouted += fee;
        if (recipient == address(revertingRecipient)) {
            ghostRevertingNativeAccrued += cDelta;
        }
    }

    function accrueQuoteFee(uint256 tokenSeed, uint96 rawAmount) external {
        uint256 fee = bound(uint256(rawAmount), 1, 100_000e6);
        address token = quoteTokens[tokenSeed % quoteTokens.length];
        address recipient = factory.feeRecipientOf(token);

        uint256 creatorBefore = feeRouter.creatorFeesQuote(recipient, address(quoteToken));
        uint256 treasuryBefore = feeRouter.treasuryFeesQuote(address(quoteToken));
        uint256 buybackBefore = feeRouter.pendingBuybackQuote(address(quoteToken));

        quoteToken.mint(address(lpLocker), fee);
        vm.startPrank(address(lpLocker));
        quoteToken.approve(address(feeRouter), fee);
        feeRouter.routeFeeToken(token, recipient, address(quoteToken), fee);
        vm.stopPrank();

        uint256 cDelta = feeRouter.creatorFeesQuote(recipient, address(quoteToken)) - creatorBefore;
        uint256 tDelta = feeRouter.treasuryFeesQuote(address(quoteToken)) - treasuryBefore;
        uint256 bDelta = feeRouter.pendingBuybackQuote(address(quoteToken)) - buybackBefore;

        if (cDelta + tDelta + bDelta != fee) {
            ghostSplitConservationViolated = true;
        }
        if (tDelta != (fee * 1000) / 10_000 || bDelta != (fee * 2000) / 10_000) {
            ghostSplitConservationViolated = true;
        }

        ghostQuoteRouted += fee;
    }

    function claimCreatorNative(uint256 recipientSeed) external {
        uint256 idx = recipientSeed % 3;
        if (idx == 2) {
            uint256 owed = feeRouter.creatorFees(address(revertingRecipient));
            if (owed == 0) return;
            ghostRevertingClaimAttempts += 1;
            bool ok = revertingRecipient.tryClaimNative(feeRouter);
            if (ok) {
                ghostRevertingClaimSucceeded += 1;
            }
            return;
        }

        address recipient = idx == 0 ? creatorA : creatorB;
        uint256 amount = feeRouter.creatorFees(recipient);
        if (amount == 0) return;

        vm.prank(recipient);
        feeRouter.claimCreatorFees();
        ghostCreatorNativeClaimed += amount;
    }

    function claimCreatorQuote(uint256 recipientSeed) external {
        uint256 idx = recipientSeed % 3;
        address recipient = idx == 0 ? creatorA : (idx == 1 ? creatorB : address(revertingRecipient));
        uint256 amount = feeRouter.creatorFeesQuote(recipient, address(quoteToken));
        if (amount == 0) return;

        if (recipient == address(revertingRecipient)) {
            revertingRecipient.claimQuote(feeRouter, address(quoteToken));
        } else {
            vm.prank(recipient);
            feeRouter.claimCreatorFeesQuote(address(quoteToken));
        }
        ghostCreatorQuoteClaimed += amount;
    }

    function claimTreasuryNative() external {
        uint256 amount = feeRouter.treasuryFees();
        if (amount == 0) return;
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        ghostTreasuryNativeClaimed += amount;
    }

    function claimTreasuryQuote() external {
        uint256 amount = feeRouter.treasuryFeesQuote(address(quoteToken));
        if (amount == 0) return;
        vm.prank(treasury);
        feeRouter.claimTreasuryFeesQuote(address(quoteToken));
        ghostTreasuryQuoteClaimed += amount;
    }

    // -------------------------------------------------------------------------
    // 2. HolderDividendPool stakes, unstakes, syncs, and claims
    // -------------------------------------------------------------------------

    function stakeDividend(uint256 poolSeed, uint256 stakerSeed, uint256 rawAmount) external {
        HolderDividendPool pool = (poolSeed % 2 == 0) ? nativeDivPool : quoteDivPool;
        address token = pool.launchToken();
        address staker = stakers[stakerSeed % stakers.length];
        uint256 bal = IERC20(token).balanceOf(staker);
        if (bal == 0) return;

        uint256 amount = bound(rawAmount, 1, bal);
        (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(pool));

        vm.startPrank(staker);
        IERC20(token).approve(address(pool), amount);
        pool.stake(amount);
        vm.stopPrank();

        _recordPoolRouterPulls(address(pool), nBefore, qBefore);
    }

    function unstakeDividend(uint256 poolSeed, uint256 stakerSeed, uint256 rawAmount) external {
        HolderDividendPool pool = (poolSeed % 2 == 0) ? nativeDivPool : quoteDivPool;
        address staker = stakers[stakerSeed % stakers.length];
        uint256 staked = pool.stakedBalance(staker);
        if (staked == 0) return;

        uint256 amount = bound(rawAmount, 1, staked);

        // Verify same-block unstake guard always reverts before rolling forward
        if (vm.getBlockNumber() <= pool.lastStakeBlock(staker)) {
            vm.prank(staker);
            try pool.unstake(amount) {
                ghostSameBlockUnstakeSucceeded = true;
            } catch {}
            vm.roll(vm.getBlockNumber() + 1);
        }

        (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(pool));

        vm.prank(staker);
        pool.unstake(amount);

        _recordPoolRouterPulls(address(pool), nBefore, qBefore);
    }

    function syncDividends(uint256 poolSeed) external {
        if (poolSeed % 2 == 0) {
            (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(nativeDivPool));
            nativeDivPool.syncRewards();
            _recordPoolRouterPulls(address(nativeDivPool), nBefore, qBefore);
        } else {
            (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(quoteDivPool));
            quoteDivPool.syncRewardsToken(address(quoteToken));
            _recordPoolRouterPulls(address(quoteDivPool), nBefore, qBefore);
        }
    }

    function claimDividends(uint256 poolSeed, uint256 stakerSeed, bool useClaimAll) external {
        address staker = stakers[stakerSeed % stakers.length];

        if (poolSeed % 2 == 0) {
            (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(nativeDivPool));
            (,,, uint256 claimedBefore,) = nativeDivPool.assetState(address(0));

            vm.prank(staker);
            if (useClaimAll) {
                try nativeDivPool.claimAll() {} catch {}
            } else {
                try nativeDivPool.claim() {} catch {}
            }

            (,,, uint256 claimedAfter,) = nativeDivPool.assetState(address(0));
            ghostNativeDivClaimed += claimedAfter - claimedBefore;
            _recordPoolRouterPulls(address(nativeDivPool), nBefore, qBefore);
        } else {
            (uint256 nBefore, uint256 qBefore) = _snapshotPoolRouterPending(address(quoteDivPool));
            (,,, uint256 claimedBefore,) = quoteDivPool.assetState(address(quoteToken));

            vm.prank(staker);
            if (useClaimAll) {
                try quoteDivPool.claimAll() {} catch {}
            } else {
                try quoteDivPool.claimToken(address(quoteToken)) {} catch {}
            }

            (,,, uint256 claimedAfter,) = quoteDivPool.assetState(address(quoteToken));
            ghostQuoteDivClaimed += claimedAfter - claimedBefore;
            _recordPoolRouterPulls(address(quoteDivPool), nBefore, qBefore);
        }
    }

    // -------------------------------------------------------------------------
    // 3. TaxRouter swaps & DirectLaunchFactory tax cap enforcement (<= 500 bps)
    // -------------------------------------------------------------------------

    function taxedBuy(uint256 tokenSeed, uint256 traderSeed, uint96 rawAmount) external {
        address token = allLaunchedTokens[tokenSeed % allLaunchedTokens.length];
        address trader = stakers[traderSeed % stakers.length];
        address quote = factory.quoteOf(token);
        address recipient = factory.feeRecipientOf(token);

        if (quote == address(wokb)) {
            uint256 amountIn = bound(uint256(rawAmount), 0.001 ether, 5 ether);
            uint256 totalBefore = feeRouter.totalFeesCollected();
            uint256 revBefore = feeRouter.creatorFees(address(revertingRecipient));

            vm.deal(trader, trader.balance + amountIn);
            vm.prank(trader);
            try taxRouter.buyWithOkb{value: amountIn}(token, 1) {
                uint256 taxCollected = feeRouter.totalFeesCollected() - totalBefore;
                if (taxCollected > (amountIn * 500) / 10_000) {
                    ghostTaxCapViolated = true;
                }
                ghostNativeRouted += taxCollected;
                if (recipient == address(revertingRecipient)) {
                    ghostRevertingNativeAccrued += feeRouter.creatorFees(address(revertingRecipient)) - revBefore;
                }
                ghostTaxedSwapsExecuted += 1;
            } catch {}
        } else {
            uint256 amountIn = bound(uint256(rawAmount), 1e6, 5_000e6);
            uint256 routerQuoteBefore = quoteToken.balanceOf(address(feeRouter));

            quoteToken.mint(trader, amountIn);
            vm.startPrank(trader);
            quoteToken.approve(address(taxRouter), amountIn);
            try taxRouter.buyWithQuote(token, amountIn, 1) {
                uint256 taxCollected = quoteToken.balanceOf(address(feeRouter)) - routerQuoteBefore;
                if (taxCollected > (amountIn * 500) / 10_000) {
                    ghostTaxCapViolated = true;
                }
                ghostQuoteRouted += taxCollected;
                ghostTaxedSwapsExecuted += 1;
            } catch {}
            vm.stopPrank();
        }
    }

    function taxedSell(uint256 tokenSeed, uint256 traderSeed, uint96 rawAmount) external {
        address token = allLaunchedTokens[tokenSeed % allLaunchedTokens.length];
        address trader = stakers[traderSeed % stakers.length];
        uint256 bal = IERC20(token).balanceOf(trader);
        if (bal < 10_000) return;

        uint256 tokenIn = bound(uint256(rawAmount), 10_000, bal > 10_000_000 ether ? 10_000_000 ether : bal);
        address quote = factory.quoteOf(token);
        address recipient = factory.feeRecipientOf(token);

        uint256 totalBefore = feeRouter.totalFeesCollected();
        uint256 revBefore = feeRouter.creatorFees(address(revertingRecipient));
        uint256 routerQuoteBefore = quoteToken.balanceOf(address(feeRouter));

        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), tokenIn);
        try taxRouter.sellForQuote(token, tokenIn, 1) returns (uint256 quoteOut) {
            if (quote == address(wokb)) {
                uint256 taxCollected = feeRouter.totalFeesCollected() - totalBefore;
                uint256 grossOut = quoteOut + taxCollected;
                if (taxCollected > (grossOut * 500) / 10_000) {
                    ghostTaxCapViolated = true;
                }
                ghostNativeRouted += taxCollected;
                if (recipient == address(revertingRecipient)) {
                    ghostRevertingNativeAccrued += feeRouter.creatorFees(address(revertingRecipient)) - revBefore;
                }
            } else {
                uint256 taxCollected = quoteToken.balanceOf(address(feeRouter)) - routerQuoteBefore;
                uint256 grossOut = quoteOut + taxCollected;
                if (taxCollected > (grossOut * 500) / 10_000) {
                    ghostTaxCapViolated = true;
                }
                ghostQuoteRouted += taxCollected;
            }
            ghostTaxedSwapsExecuted += 1;
        } catch {}
        vm.stopPrank();
    }

    function launchWithRandomTax(uint16 rawTaxBps, bool useQuote, uint256 creatorSeed) external {
        address creator = (creatorSeed % 2 == 0) ? creatorA : creatorB;
        address quote = useQuote ? address(quoteToken) : address(wokb);
        uint256 fee = factory.launchFeeOKB();
        bytes32 salt = keccak256(abi.encode("inv-launch", ++saltCounter));

        if (rawTaxBps > factory.MAX_EXTRA_TAX_BPS()) {
            vm.deal(creator, creator.balance + fee);
            vm.prank(creator);
            try factory.launchQuoted{value: fee}(
                "OverCap", "OVC", "ipfs://overcap", creator, 0, salt, 0, quote, rawTaxBps, 0
            ) {
                ghostOverCapLaunchSucceeded = true;
            } catch {}
            return;
        }

        if (dynamicLaunchCount >= MAX_DYNAMIC_LAUNCHES) return;

        vm.deal(creator, creator.balance + fee);
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launchQuoted{value: fee}(
            "InvToken", "INVT", "ipfs://inv", creator, uint8(creatorSeed % 3), salt, 0, quote, rawTaxBps, 0
        );

        // Seed swap router so newly launched token can also be traded via TaxRouter
        npm.seedRouter(token, address(swapRouter), 100_000_000 ether);
        allLaunchedTokens.push(token);
        allLockedPositions.push(posId);
        if (quote == address(wokb)) {
            nativeTokens.push(token);
        } else {
            quoteTokens.push(token);
        }
        dynamicLaunchCount += 1;
    }

    // -------------------------------------------------------------------------
    // 4. LpLocker fee collection & adversarial withdrawal resistance
    // -------------------------------------------------------------------------

    function collectAndAttackLpLocker(uint256 posSeed, address attacker, uint64 rawQuoteFee) external {
        uint256 idx = posSeed % allLockedPositions.length;
        uint256 posId = allLockedPositions[idx];
        address token = allLaunchedTokens[idx];
        address quote = factory.quoteOf(token);
        address recipient = factory.feeRecipientOf(token);

        // Accrue realistic quote-side LP fees and collect via LpLocker
        uint128 qFee = uint128(bound(uint256(rawQuoteFee), 1e6, quote == address(wokb) ? 5 ether : 10_000e6));
        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (quote == address(wokb)) {
            vm.deal(address(this), address(this).balance + qFee);
            wokb.deposit{value: qFee}();
            wokb.transfer(address(npm), qFee);
        } else {
            quoteToken.mint(address(npm), qFee);
        }

        if (token0 == quote) {
            npm.accrueFees(posId, qFee, 0);
        } else {
            npm.accrueFees(posId, 0, qFee);
        }

        uint256 totalBefore = feeRouter.totalFeesCollected();
        uint256 revBefore = feeRouter.creatorFees(address(revertingRecipient));
        uint256 routerQuoteBefore = quoteToken.balanceOf(address(feeRouter));

        lpLocker.collectFees(posId);

        if (quote == address(wokb)) {
            ghostNativeRouted += feeRouter.totalFeesCollected() - totalBefore;
            if (recipient == address(revertingRecipient)) {
                ghostRevertingNativeAccrued += feeRouter.creatorFees(address(revertingRecipient)) - revBefore;
            }
        } else {
            ghostQuoteRouted += quoteToken.balanceOf(address(feeRouter)) - routerQuoteBefore;
        }

        // Adversarial LP NFT withdrawal / transfer / burn attempts must always fail
        if (attacker == address(0) || attacker == address(lpLocker)) {
            attacker = address(0xBAD);
        }
        ghostLpAttackAttempts += 1;

        vm.startPrank(attacker);
        try npm.safeTransferFrom(address(lpLocker), attacker, posId) {
            ghostLpWithdrawn = true;
        } catch {}
        try npm.burn(posId) {
            ghostLpWithdrawn = true;
        } catch {}
        try npm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: posId,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp + 1
            })
        ) {
            ghostLpWithdrawn = true;
        } catch {}
        try lpLocker.lockPosition(token, posId) {
            ghostLpWithdrawn = true;
        } catch {}
        vm.stopPrank();

        if (npm.ownerOf(posId) != address(lpLocker)) {
            ghostLpWithdrawn = true;
        }
    }

    // -------------------------------------------------------------------------
    // Helpers & views
    // -------------------------------------------------------------------------

    function _snapshotPoolRouterPending(address pool) internal view returns (uint256 nativePending, uint256 quotePending) {
        nativePending = feeRouter.creatorFees(pool);
        quotePending = feeRouter.creatorFeesQuote(pool, address(quoteToken));
    }

    function _recordPoolRouterPulls(address pool, uint256 nativeBefore, uint256 quoteBefore) internal {
        uint256 nativeAfter = feeRouter.creatorFees(pool);
        uint256 quoteAfter = feeRouter.creatorFeesQuote(pool, address(quoteToken));
        if (nativeBefore > nativeAfter) {
            ghostCreatorNativeClaimed += nativeBefore - nativeAfter;
        }
        if (quoteBefore > quoteAfter) {
            ghostCreatorQuoteClaimed += quoteBefore - quoteAfter;
        }
    }

    function launchedTokenCount() external view returns (uint256) {
        return allLaunchedTokens.length;
    }

    function recipientCount() external view returns (uint256) {
        return allRecipients.length;
    }
}

/// @title InvariantProtocolTest
/// @notice End-to-end stateful Foundry invariant suite verifying FeeRouter solvency and 70/10/20 conservation
///         (including reverting recipients), HolderDividendPool staking & dividend solvency, TaxRouter 5% cap,
///         and LpLocker NFT immutability across 256+ runs and 16,384+ randomized calls per invariant.
contract InvariantProtocolTest is StdInvariant, Test {
    address internal treasury = address(0xFEE1);
    address internal creatorA = address(0xC101);
    address internal creatorB = address(0xC202);
    address[4] internal stakers = [address(0x5101), address(0x5202), address(0x5303), address(0x5404)];

    MockWOKB internal wokb;
    MockQuoteERC20 internal quoteToken;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal lpLocker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;
    HolderDividendPool internal nativeDivPool;
    HolderDividendPool internal quoteDivPool;
    RevertingFeeRecipient internal revertingRecipient;
    ProtocolInvariantHandler internal handler;

    function setUp() public {
        wokb = new MockWOKB();
        quoteToken = new MockQuoteERC20("USD Quote", "USDQ", 6);
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        revertingRecipient = new RevertingFeeRecipient();

        feeRouter = new FeeRouter(address(this), treasury, address(wokb), address(swapRouter), address(v3Factory));
        lpLocker = new LpLocker(address(this), address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(address(this));
        factory = new DirectLaunchFactory(
            address(this),
            address(feeRouter),
            address(lpLocker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));

        feeRouter.setWiring(address(factory), address(lpLocker));
        feeRouter.setTaxRouter(address(taxRouter));
        lpLocker.setFactory(address(factory));
        factory.setQuote(address(quoteToken), true, 6, 32_000e6, 100_000e6, 200_000e6);

        dividendFactory = new HolderDividendFactory(address(feeRouter), address(factory));

        // Seed swap router with WOKB and quoteToken liquidity for sells
        vm.deal(address(this), 500 ether);
        wokb.deposit{value: 500 ether}();
        wokb.transfer(address(swapRouter), 500 ether);
        quoteToken.mint(address(swapRouter), 50_000_000e6);

        address[5] memory initialTokens;
        uint256[5] memory initialPositions;
        uint256 fee = factory.launchFeeOKB();
        vm.deal(creatorA, 10 ether);
        vm.deal(creatorB, 10 ether);

        // 0: WOKB-quoted, normal creator, 2% tax
        vm.prank(creatorA);
        (initialTokens[0], initialPositions[0],) = factory.launchQuoted{value: fee}(
            "Alpha", "ALP", "ipfs://a", creatorA, 0, bytes32(uint256(1)), 0, address(wokb), 200, 0
        );

        // 1: WOKB-quoted, reverting recipient, 3.5% tax
        vm.prank(creatorA);
        (initialTokens[1], initialPositions[1],) = factory.launchQuoted{value: fee}(
            "RevertOKB", "ROKB", "ipfs://b", address(revertingRecipient), 0, bytes32(uint256(2)), 0, address(wokb), 350, 0
        );

        // 2: WOKB-quoted, HolderDividendPool recipient, 5% tax
        bytes32 saltNativeDiv = bytes32(uint256(3));
        address predictedNativeToken = factory.predictToken(creatorB, "DivOKB", "DOKB", saltNativeDiv);
        address predictedNativePool = dividendFactory.predictPool(predictedNativeToken);
        vm.prank(creatorB);
        (initialTokens[2], initialPositions[2],) = factory.launchQuoted{value: fee}(
            "DivOKB", "DOKB", "ipfs://c", predictedNativePool, 0, saltNativeDiv, 0, address(wokb), 500, 0
        );
        nativeDivPool = HolderDividendPool(payable(dividendFactory.deployPool(initialTokens[2])));

        // 3: ERC-20 quoted, HolderDividendPool recipient, 4% tax
        bytes32 saltQuoteDiv = bytes32(uint256(4));
        address predictedQuoteToken = factory.predictToken(creatorB, "DivUSD", "DUSD", saltQuoteDiv);
        address predictedQuotePool = dividendFactory.predictPool(predictedQuoteToken);
        vm.prank(creatorB);
        (initialTokens[3], initialPositions[3],) = factory.launchQuoted{value: fee}(
            "DivUSD", "DUSD", "ipfs://d", predictedQuotePool, 0, saltQuoteDiv, 0, address(quoteToken), 400, 0
        );
        quoteDivPool = HolderDividendPool(payable(dividendFactory.deployPool(initialTokens[3])));

        // 4: ERC-20 quoted, reverting recipient, 1% tax
        vm.prank(creatorA);
        (initialTokens[4], initialPositions[4],) = factory.launchQuoted{value: fee}(
            "RevertUSD", "RUSD", "ipfs://e", address(revertingRecipient), 0, bytes32(uint256(5)), 0, address(quoteToken), 100, 0
        );

        // Seed swapRouter and stakers with launch tokens from MockPositionManager
        for (uint256 i = 0; i < 5; i++) {
            npm.seedRouter(initialTokens[i], address(swapRouter), 200_000_000 ether);
            for (uint256 s = 0; s < stakers.length; s++) {
                npm.seedRouter(initialTokens[i], stakers[s], 50_000_000 ether);
            }
        }

        handler = new ProtocolInvariantHandler(
            factory,
            feeRouter,
            lpLocker,
            taxRouter,
            nativeDivPool,
            quoteDivPool,
            wokb,
            quoteToken,
            npm,
            swapRouter,
            revertingRecipient,
            treasury,
            creatorA,
            creatorB,
            stakers,
            initialTokens,
            initialPositions
        );

        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_FeeRouterSolvency() public view {
        uint256 sumCreatorNative;
        uint256 sumCreatorQuote;
        uint256 count = handler.recipientCount();
        for (uint256 i = 0; i < count; i++) {
            address r = handler.allRecipients(i);
            sumCreatorNative += feeRouter.creatorFees(r);
            sumCreatorQuote += feeRouter.creatorFeesQuote(r, address(quoteToken));
        }

        uint256 nativeLiabilities = sumCreatorNative + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB();
        assertGe(address(feeRouter).balance, nativeLiabilities, "FeeRouter native insolvent");

        uint256 quoteLiabilities = sumCreatorQuote + feeRouter.treasuryFeesQuote(address(quoteToken))
            + feeRouter.pendingBuybackQuote(address(quoteToken));
        assertGe(quoteToken.balanceOf(address(feeRouter)), quoteLiabilities, "FeeRouter quote insolvent");
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_Exact70_10_20Conservation() public view {
        assertFalse(handler.ghostSplitConservationViolated(), "70/10/20 split wei leak detected");

        // Native OKB conservation
        assertEq(
            feeRouter.totalFeesCollected(),
            feeRouter.totalCreatorFeesAccrued() + feeRouter.totalTreasuryFeesAccrued() + feeRouter.pendingBuybackOKB()
                + feeRouter.totalOkbSpentOnBuybacks(),
            "FeeRouter native internal conservation mismatch"
        );
        assertEq(feeRouter.totalFeesCollected(), handler.ghostNativeRouted(), "Native routed mismatch");

        uint256 sumCreatorNative;
        uint256 sumCreatorQuote;
        uint256 count = handler.recipientCount();
        for (uint256 i = 0; i < count; i++) {
            address r = handler.allRecipients(i);
            sumCreatorNative += feeRouter.creatorFees(r);
            sumCreatorQuote += feeRouter.creatorFeesQuote(r, address(quoteToken));
        }

        assertEq(
            feeRouter.totalCreatorFeesAccrued(),
            sumCreatorNative + handler.ghostCreatorNativeClaimed(),
            "Native creator fee conservation mismatch"
        );
        assertEq(
            feeRouter.totalTreasuryFeesAccrued(),
            feeRouter.treasuryFees() + handler.ghostTreasuryNativeClaimed(),
            "Native treasury fee conservation mismatch"
        );

        // ERC-20 quote conservation
        uint256 accountedQuote = sumCreatorQuote + handler.ghostCreatorQuoteClaimed()
            + feeRouter.treasuryFeesQuote(address(quoteToken)) + handler.ghostTreasuryQuoteClaimed()
            + feeRouter.pendingBuybackQuote(address(quoteToken));
        assertEq(accountedQuote, handler.ghostQuoteRouted(), "Quote fee conservation mismatch");
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_RevertingRecipientPreservesBalance() public view {
        assertEq(handler.ghostRevertingClaimSucceeded(), 0, "Reverting recipient unexpectedly claimed native OKB");
        assertEq(
            feeRouter.creatorFees(address(revertingRecipient)),
            handler.ghostRevertingNativeAccrued(),
            "Reverting recipient balance corrupted after failed claim"
        );
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_HolderDividendPoolSolvency() public view {
        assertFalse(handler.ghostSameBlockUnstakeSucceeded(), "Same-block unstake guard bypassed");

        // Native dividend pool
        {
            uint256 sumStaked;
            uint256 sumPending;
            for (uint256 i = 0; i < stakers.length; i++) {
                sumStaked += nativeDivPool.stakedBalance(stakers[i]);
                sumPending += nativeDivPool.pendingRewards(stakers[i]);
            }
            assertEq(nativeDivPool.totalStaked(), sumStaked, "Native pool totalStaked mismatch");
            assertGe(
                IERC20(nativeDivPool.launchToken()).balanceOf(address(nativeDivPool)),
                nativeDivPool.totalStaked(),
                "Native pool stake token insolvent"
            );

            (, uint256 undist, uint256 totalRec, uint256 totalClaimed, uint256 accBal) =
                nativeDivPool.assetState(address(0));
            assertEq(totalClaimed, handler.ghostNativeDivClaimed(), "Native pool totalClaimed mismatch");
            assertEq(accBal, totalRec - totalClaimed, "Native pool accountedBalance mismatch");
            assertLe(totalClaimed + sumPending + undist, totalRec, "Native pool over-credited");
            assertGe(address(nativeDivPool).balance, sumPending + undist, "Native pool dividend insolvent");
            assertGe(address(nativeDivPool).balance, accBal, "Native pool balance < accountedBalance");
        }

        // Quote dividend pool
        {
            uint256 sumStaked;
            uint256 sumPending;
            for (uint256 i = 0; i < stakers.length; i++) {
                sumStaked += quoteDivPool.stakedBalance(stakers[i]);
                sumPending += quoteDivPool.pendingRewardsToken(stakers[i], address(quoteToken));
            }
            assertEq(quoteDivPool.totalStaked(), sumStaked, "Quote pool totalStaked mismatch");
            assertGe(
                IERC20(quoteDivPool.launchToken()).balanceOf(address(quoteDivPool)),
                quoteDivPool.totalStaked(),
                "Quote pool stake token insolvent"
            );

            (, uint256 undist, uint256 totalRec, uint256 totalClaimed, uint256 accBal) =
                quoteDivPool.assetState(address(quoteToken));
            assertEq(totalClaimed, handler.ghostQuoteDivClaimed(), "Quote pool totalClaimed mismatch");
            assertEq(accBal, totalRec - totalClaimed, "Quote pool accountedBalance mismatch");
            assertLe(totalClaimed + sumPending + undist, totalRec, "Quote pool over-credited");
            assertGe(
                quoteToken.balanceOf(address(quoteDivPool)),
                sumPending + undist,
                "Quote pool dividend insolvent"
            );
            assertGe(
                quoteToken.balanceOf(address(quoteDivPool)),
                accBal,
                "Quote pool balance < accountedBalance"
            );
        }
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_TaxRouterFeeCapEnforced() public view {
        assertFalse(handler.ghostOverCapLaunchSucceeded(), "Launch with >500 bps tax succeeded");
        assertFalse(handler.ghostTaxCapViolated(), "TaxRouter collected >5% tax");

        uint256 count = handler.launchedTokenCount();
        for (uint256 i = 0; i < count; i++) {
            address token = handler.allLaunchedTokens(i);
            assertLe(factory.extraTaxBpsOf(token), 500, "Token extraTaxBps exceeds 500 bps");
        }
    }

    /// forge-config: default.invariant.runs = 256
    /// forge-config: default.invariant.depth = 64
    function invariant_LpLockerImmutability() public view {
        assertFalse(handler.ghostLpWithdrawn(), "Locked LP NFT was withdrawn or mutated");

        uint256 count = handler.launchedTokenCount();
        for (uint256 i = 0; i < count; i++) {
            address token = handler.allLaunchedTokens(i);
            uint256 posId = handler.allLockedPositions(i);
            assertEq(lpLocker.positionOf(token), posId, "positionOf mismatch");
            assertEq(lpLocker.tokenOfPosition(posId), token, "tokenOfPosition mismatch");
            assertEq(npm.ownerOf(posId), address(lpLocker), "LpLocker lost ownership of LP NFT");
            (,,,,,,, uint128 liquidity,,,,) = npm.positions(posId);
            assertGt(liquidity, 0, "Locked LP liquidity drained");
        }
    }
}
