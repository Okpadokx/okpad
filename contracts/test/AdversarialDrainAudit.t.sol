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
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {INonfungiblePositionManager} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Malicious feeRecipient whose receive() always reverts.
contract RevertingFeeRecipient {
    receive() external payable {
        revert("RevertingFeeRecipient: reject");
    }

    function attemptClaim(FeeRouter router) external {
        router.claimCreatorFees();
    }
}

/// @notice Malicious feeRecipient whose receive() burns all forwarded gas.
contract GasGriefingFeeRecipient {
    receive() external payable {
        uint256 x = 1;
        while (x > 0) {
            x++;
        }
    }

    function attemptClaim(FeeRouter router) external {
        router.claimCreatorFees();
    }
}

/// @notice Malicious contract that attempts reentrancy during TaxRouter.sellForQuote native OKB payout.
contract ReentrantTaxSeller {
    TaxRouter public immutable taxRouter;
    address public token;
    uint256 public reenterAttempts;
    bool public reenterSucceeded;

    constructor(TaxRouter taxRouter_) {
        taxRouter = taxRouter_;
    }

    function executeSell(address token_, uint256 amount) external {
        token = token_;
        IERC20(token_).approve(address(taxRouter), amount);
        taxRouter.sellForQuote(token_, amount, 1);
    }

    receive() external payable {
        if (reenterAttempts == 0) {
            reenterAttempts += 1;
            try taxRouter.sellForQuote(token, 1 ether, 1) {
                reenterSucceeded = true;
            } catch {}
            try taxRouter.buyWithOkb{value: 0.01 ether}(token, 1) {
                reenterSucceeded = true;
            } catch {}
        }
    }
}

/// @notice Malicious contract that attempts reentrancy on HolderDividendPool during native OKB claim.
contract ReentrantDividendActor {
    HolderDividendPool public immutable pool;
    address public immutable token;
    uint256 public reenterAttempts;
    bool public reenterSucceeded;

    constructor(HolderDividendPool pool_, address token_) {
        pool = pool_;
        token = token_;
    }

    function stakeTokens(uint256 amount) external {
        IERC20(token).approve(address(pool), amount);
        pool.stake(amount);
    }

    function triggerClaim() external returns (uint256) {
        return pool.claim();
    }

    receive() external payable {
        if (reenterAttempts == 0) {
            reenterAttempts += 1;
            try pool.claim() {
                reenterSucceeded = true;
            } catch {}
            try pool.claimAll() {
                reenterSucceeded = true;
            } catch {}
            try pool.stake(1 ether) {
                reenterSucceeded = true;
            } catch {}
            try pool.unstake(1 ether) {
                reenterSucceeded = true;
            } catch {}
        }
    }
}

/// @notice Comprehensive adversarial drain, lock-escape, DoS, griefing, and conservation audit across all 6 OKPad contracts.
contract AdversarialDrainAuditTest is Test {
    address internal owner = address(this);
    address internal treasury = address(0xFEE1);
    address internal creator = address(0xC001);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal attacker = address(0xBAD);

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal positionManager;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;

    FeeRouter internal feeRouter;
    LpLocker internal lpLocker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        positionManager = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        lpLocker = new LpLocker(owner, address(positionManager), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(lpLocker),
            address(positionManager),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        dividendFactory = new HolderDividendFactory(address(feeRouter), address(factory));

        feeRouter.setWiring(address(factory), address(lpLocker));
        feeRouter.setTaxRouter(address(taxRouter));
        lpLocker.setFactory(address(factory));

        factory.setQuote(address(usdc), true, 6, 32_000e6, 100_000e6, 200_000e6);

        vm.deal(creator, 500 ether);
        vm.deal(alice, 500 ether);
        vm.deal(bob, 500 ether);
        vm.deal(attacker, 500 ether);
        vm.deal(address(swapRouter), 500 ether);
        vm.prank(address(swapRouter));
        wokb.deposit{value: 200 ether}();

        usdc.mint(creator, 500_000e6);
        usdc.mint(alice, 500_000e6);
        usdc.mint(attacker, 500_000e6);
        usdc.mint(address(swapRouter), 500_000e6);
    }

    function _launchWokbToken(address launcher, address feeRecipient, uint16 extraTaxBps, bytes32 salt)
        internal
        returns (address token, uint256 positionId)
    {
        vm.prank(launcher);
        (token, positionId,) = factory.launchQuoted{value: 0.01 ether}(
            "Audit Token", "AUD", "ipfs://audit", feeRecipient, 0, salt, 0, address(wokb), extraTaxBps, 0
        );
        // Seed mock router with liquidity for swaps
        positionManager.seedRouter(token, address(swapRouter), 200_000_000 ether);
    }

    // =========================================================================
    // 1. LP LOCK ESCAPE TESTS (LpLocker)
    // =========================================================================

    function test_LpLockEscape_OwnerCreatorAttackerCannotExtractNft() public {
        (address token, uint256 posId) = _launchWokbToken(creator, creator, 0, bytes32("lp1"));
        assertEq(positionManager.ownerOf(posId), address(lpLocker));
        assertEq(lpLocker.positionOf(token), posId);

        // Owner cannot transfer NFT out of LpLocker
        vm.prank(owner);
        vm.expectRevert("MockNPM: unauthorized");
        positionManager.safeTransferFrom(address(lpLocker), owner, posId);

        // Creator cannot transfer NFT out of LpLocker
        vm.prank(creator);
        vm.expectRevert("MockNPM: unauthorized");
        positionManager.safeTransferFrom(address(lpLocker), creator, posId);

        // Attacker cannot transfer NFT out of LpLocker
        vm.prank(attacker);
        vm.expectRevert("MockNPM: unauthorized");
        positionManager.safeTransferFrom(address(lpLocker), attacker, posId);

        // Burn and decreaseLiquidity are impossible (LpLocker exposes no escape surface)
        vm.prank(attacker);
        vm.expectRevert("MockNPM: locked");
        positionManager.burn(posId);

        vm.prank(owner);
        vm.expectRevert("MockNPM: locked");
        positionManager.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: posId,
                liquidity: 1,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp
            })
        );

        // NFT remains permanently owned by LpLocker
        assertEq(positionManager.ownerOf(posId), address(lpLocker));
    }

    function test_LpLockEscape_SpoofedTokenIdAndNonFactoryLockRejected() public {
        (address token, uint256 posId) = _launchWokbToken(creator, creator, 0, bytes32("lp2"));

        // Non-factory caller cannot call lockPosition
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        lpLocker.lockPosition(token, posId);

        // Even owner cannot call lockPosition
        vm.prank(owner);
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        lpLocker.lockPosition(token, posId);

        // Spoofed/unknown tokenId cannot collect fees
        vm.prank(attacker);
        vm.expectRevert(LpLocker.UnknownToken.selector);
        lpLocker.collectFees(999_999);

        // Factory cannot be re-set once locked
        vm.prank(owner);
        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        lpLocker.setFactory(attacker);
    }

    // =========================================================================
    // 2. MALICIOUS feeRecipient DoS TESTS (FeeRouter / LpLocker / TaxRouter)
    // =========================================================================

    function test_MaliciousFeeRecipient_RevertingReceiveCannotDoSCollectRouteOrSwap() public {
        RevertingFeeRecipient evil = new RevertingFeeRecipient();
        (address token, uint256 posId) = _launchWokbToken(creator, address(evil), 300, bytes32("evil1"));
        (address healthyToken, uint256 healthyPosId) = _launchWokbToken(alice, alice, 0, bytes32("good1"));

        // Accrue WOKB LP fees on the evil-recipient token
        vm.deal(address(positionManager), 20 ether);
        vm.prank(address(positionManager));
        wokb.deposit{value: 20 ether}();
        bool evilTokenIs0 = token < address(wokb);
        positionManager.accrueFees(posId, evilTokenIs0 ? 0 : 5 ether, evilTokenIs0 ? 5 ether : 0);

        // LpLocker.collectFees MUST succeed despite reverting feeRecipient (pull-based FeeRouter)
        uint256 routed = lpLocker.collectFees(posId);
        assertEq(routed, 5 ether);
        assertGt(feeRouter.creatorFees(address(evil)), 0);

        // TaxRouter swaps on the evil-recipient token MUST succeed
        vm.prank(bob);
        uint256 bought = taxRouter.buyWithOkb{value: 2 ether}(token, 1);
        assertGt(bought, 0);

        vm.startPrank(bob);
        IERC20(token).approve(address(taxRouter), bought / 2);
        uint256 soldOkb = taxRouter.sellForQuote(token, bought / 2, 1);
        vm.stopPrank();
        assertGt(soldOkb, 0);

        // Healthy creator & treasury claims remain completely unaffected
        bool healthyIs0 = healthyToken < address(wokb);
        positionManager.accrueFees(healthyPosId, healthyIs0 ? 0 : 2 ether, healthyIs0 ? 2 ether : 0);
        lpLocker.collectFees(healthyPosId);

        uint256 aliceBalBefore = alice.balance;
        vm.prank(alice);
        feeRouter.claimCreatorFees();
        assertGt(alice.balance, aliceBalBefore);

        uint256 treasuryBefore = treasury.balance;
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        assertGt(treasury.balance, treasuryBefore);

        // Only the malicious recipient's own claim reverts
        vm.expectRevert(FeeRouter.ClaimFailed.selector);
        evil.attemptClaim(feeRouter);
    }

    function test_MaliciousFeeRecipient_GasGriefingCannotDoSProtocol() public {
        GasGriefingFeeRecipient grief = new GasGriefingFeeRecipient();
        (address token, uint256 posId) = _launchWokbToken(creator, address(grief), 500, bytes32("grief1"));

        vm.deal(address(positionManager), 10 ether);
        vm.prank(address(positionManager));
        wokb.deposit{value: 10 ether}();
        bool tokenIs0 = token < address(wokb);
        positionManager.accrueFees(posId, tokenIs0 ? 0 : 3 ether, tokenIs0 ? 3 ether : 0);

        // Both LpLocker.collectFees and TaxRouter.buyWithOkb complete with normal gas
        uint256 routed = lpLocker.collectFees(posId);
        assertEq(routed, 3 ether);

        vm.prank(alice);
        uint256 out = taxRouter.buyWithOkb{value: 1 ether}(token, 1);
        assertGt(out, 0);
    }

    // =========================================================================
    // 3. HOLDER DIVIDEND POOL ATTACKS & REGRESSION FOR PATCHED HIGH BUG
    // =========================================================================

    function test_DividendPool_PatchBlocksMaxRewardAssetsSlotExhaustionGriefing() public {
        // Victim predicts their launch token and pre-deploys the HolderDividendPool before launching
        bytes32 victimSalt = bytes32("victim-usdc-launch");
        // Advance nonce check: predict after attacker's 7 launches would shift nonce, so test with
        // victim predicting token address from an explicit mock or pre-deployed pool for a known address.
        // Here we deploy 7 secondary quotes on factory and try to crowd out victim's primary USDC quote.
        MockQuoteERC20[7] memory attackerQuotes;
        for (uint256 i = 0; i < 7; i++) {
            attackerQuotes[i] = new MockQuoteERC20("SpamQuote", "SPAM", 6);
            factory.setQuote(address(attackerQuotes[i]), true, 6, 10_000e6, 50_000e6, 100_000e6);
            attackerQuotes[i].mint(attacker, 100_000e6);
            attackerQuotes[i].mint(address(swapRouter), 100_000e6);
        }

        // Compute victim's exact token address AFTER 7 attacker launches (nonce = 7)
        // First deploy 7 attacker tokens pointing feeRecipient to victimPool?
        // Predict victim pool using a deterministic future launchToken address:
        // Launch 7 attacker tokens FIRST? No, attacker needs victimPool address BEFORE launching.
        // Compute what nonce 7 will produce for creator + victimSalt:
        bytes32 futureDeploySalt = keccak256(abi.encode(creator, victimSalt, uint256(0)));
        bytes memory initCode = abi.encodePacked(
            type(LaunchpadToken).creationCode, abi.encode("Victim USDC", "VUSD", address(factory))
        );
        address predictedVictimToken = address(
            uint160(uint256(keccak256(abi.encodePacked(hex"ff", address(factory), futureDeploySalt, keccak256(initCode)))))
        );

        // Victim pre-deploys the dividend pool before launching
        HolderDividendPool victimPool =
            HolderDividendPool(payable(dividendFactory.deployPool(predictedVictimToken)));

        // Attacker launches 7 tokens against 7 OTHER allowlisted quotes with feeRecipient = victimPool
        // and routes 1e6 tax fee on each to try to saturate MAX_REWARD_ASSETS (8 slots)
        for (uint256 i = 0; i < 7; i++) {
            vm.prank(attacker);
            (address spamTok,,) = factory.launchQuoted{value: 0.01 ether}(
                "Spam", "SPM", "ipfs://spam", address(victimPool), 0, bytes32(i + 1), 0, address(attackerQuotes[i]), 500, 0
            );
            positionManager.seedRouter(spamTok, address(swapRouter), 100_000_000 ether);

            vm.startPrank(attacker);
            attackerQuotes[i].approve(address(taxRouter), 10_000e6);
            taxRouter.buyWithQuote(spamTok, 10_000e6, 1);
            vm.stopPrank();

            if (i < 6) {
                // First 6 secondary quotes fit into slots 1..6 (leaving slot 7 reserved for primary quote)
                victimPool.syncRewardsToken(address(attackerQuotes[i]));
            } else {
                // 7th secondary quote MUST revert TooManyRewardAssets so primary quote slot is preserved!
                vm.expectRevert(HolderDividendPool.TooManyRewardAssets.selector);
                victimPool.syncRewardsToken(address(attackerQuotes[i]));
            }
        }

        // Now victim launches their actual token at nonce == 7 paired with USDC
        vm.prank(creator);
        (address victimToken,,) = factory.launchQuoted{value: 0.01 ether}(
            "Victim USDC", "VUSD", "ipfs://victim", address(victimPool), 0, victimSalt, 0, address(usdc), 500, 0
        );
        assertEq(victimToken, predictedVictimToken);
        positionManager.seedRouter(victimToken, address(swapRouter), 200_000_000 ether);

        // Alice buys and stakes victimToken
        vm.startPrank(alice);
        usdc.approve(address(taxRouter), 20_000e6);
        uint256 aliceTokens = taxRouter.buyWithQuote(victimToken, 20_000e6, 1);
        IERC20(victimToken).approve(address(victimPool), aliceTokens);
        victimPool.stake(aliceTokens);
        vm.stopPrank();

        // More USDC trading fees arrive for victimToken
        vm.startPrank(creator);
        usdc.approve(address(taxRouter), 50_000e6);
        taxRouter.buyWithQuote(victimToken, 50_000e6, 1);
        vm.stopPrank();

        // Alice MUST be able to sync and claim 100% of primary USDC dividends (NOT locked out!)
        uint256 aliceUsdcBefore = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 claimed = victimPool.claimToken(address(usdc));
        assertGt(claimed, 0);
        assertEq(usdc.balanceOf(alice), aliceUsdcBefore + claimed);
        assertTrue(victimPool.isTrackedAsset(address(usdc)));
    }

    function test_DividendPool_FlashLoanSameBlockUnstakeAndLateStakerBlocked() public {
        address predictedToken = factory.predictToken(creator, "DivTok", "DIV", bytes32("div1"));
        address poolAddr = dividendFactory.predictPool(predictedToken);

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            "DivTok", "DIV", "ipfs://div", poolAddr, 0, bytes32("div1"), 0, address(wokb), 500, 0
        );
        assertEq(token, predictedToken);
        positionManager.seedRouter(token, address(swapRouter), 200_000_000 ether);

        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));

        // Alice buys and stakes 100,000 tokens
        vm.prank(alice);
        uint256 aliceTokens = taxRouter.buyWithOkb{value: 10 ether}(token, 1);
        vm.startPrank(alice);
        IERC20(token).approve(address(pool), aliceTokens);
        pool.stake(aliceTokens);
        vm.stopPrank();

        // Fees accrue in FeeRouter BEFORE attacker stakes
        vm.prank(bob);
        taxRouter.buyWithOkb{value: 40 ether}(token, 1);

        // Attacker buys a massive stack and tries to JIT-stake + unstake in the same block
        vm.prank(attacker);
        uint256 atkTokens = taxRouter.buyWithOkb{value: 50 ether}(token, 1);

        vm.startPrank(attacker);
        IERC20(token).approve(address(pool), atkTokens);
        pool.stake(atkTokens);

        // Same-block unstake MUST revert
        vm.expectRevert(HolderDividendPool.SameBlockUnstake.selector);
        pool.unstake(atkTokens);

        // Attacker earned 0 of the fees that were already in FeeRouter before they staked
        assertEq(pool.pendingRewards(attacker), 0);
        vm.stopPrank();

        // Alice received 100% of the pre-existing fees
        assertGt(pool.pendingRewards(alice), 0);
    }

    function test_DividendPool_FirstDepositorOneWeiInflationBlocked() public {
        address predictedToken = factory.predictToken(creator, "InfTok", "INF", bytes32("inf1"));
        address poolAddr = dividendFactory.predictPool(predictedToken);

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            "InfTok", "INF", "ipfs://inf", poolAddr, 0, bytes32("inf1"), 0, address(wokb), 500, 0
        );
        positionManager.seedRouter(token, address(swapRouter), 200_000_000 ether);
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));

        // Attacker stakes 1 wei
        vm.prank(attacker);
        uint256 atkTokens = taxRouter.buyWithOkb{value: 1 ether}(token, 1);
        assertGt(atkTokens, 1);
        vm.startPrank(attacker);
        IERC20(token).approve(address(pool), 1);
        pool.stake(1);
        vm.stopPrank();

        // Alice stakes 10,000 ether tokens
        vm.prank(alice);
        uint256 aliceTokens = taxRouter.buyWithOkb{value: 10 ether}(token, 1);
        vm.startPrank(alice);
        IERC20(token).approve(address(pool), aliceTokens);
        pool.stake(aliceTokens);
        vm.stopPrank();

        uint256 atkPendingBefore = pool.pendingRewards(attacker);

        // New fees arrive after both are staked
        vm.prank(bob);
        taxRouter.buyWithOkb{value: 20 ether}(token, 1);
        pool.syncRewards();

        // Alice earns virtually 100% of the new fees; 1-wei attacker cannot steal Alice's share
        uint256 alicePending = pool.pendingRewards(alice);
        uint256 atkNewEarned = pool.pendingRewards(attacker) - atkPendingBefore;
        assertGt(alicePending, 0.69 ether);
        assertEq(atkNewEarned, 0);

        // Solvency check
        (,, uint256 totalReceived, uint256 totalClaimed,) = pool.assetState(address(0));
        assertLe(totalClaimed, totalReceived);
    }

    function test_DividendPool_ReentrancyOnClaimStakeUnstakeBlocked() public {
        address predictedToken = factory.predictToken(creator, "ReentTok", "RNT", bytes32("rnt1"));
        address poolAddr = dividendFactory.predictPool(predictedToken);

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            "ReentTok", "RNT", "ipfs://rnt", poolAddr, 0, bytes32("rnt1"), 0, address(wokb), 500, 0
        );
        positionManager.seedRouter(token, address(swapRouter), 200_000_000 ether);
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));

        ReentrantDividendActor actor = new ReentrantDividendActor(pool, token);
        vm.prank(attacker);
        uint256 toks = taxRouter.buyWithOkb{value: 10 ether}(token, 1);
        vm.prank(attacker);
        IERC20(token).transfer(address(actor), toks);

        actor.stakeTokens(toks / 2);
        vm.roll(block.number + 2);

        // Route native OKB fees
        vm.prank(bob);
        taxRouter.buyWithOkb{value: 20 ether}(token, 1);

        uint256 claimed = actor.triggerClaim();
        assertGt(claimed, 0);
        assertEq(actor.reenterAttempts(), 1);
        assertFalse(actor.reenterSucceeded());
    }

    function test_DividendPool_ImplementationLockedAndCreate2FrontRunHarmless() public {
        // Implementation contract is permanently locked
        HolderDividendPool impl = HolderDividendPool(payable(dividendFactory.poolImplementation()));
        vm.prank(attacker);
        vm.expectRevert(HolderDividendPool.AlreadyInitialized.selector);
        impl.initialize(address(0x1), address(feeRouter), address(factory));

        // Attacker front-running deployPool deploys the exact same immutable deterministic pool
        address predictedToken = factory.predictToken(creator, "FrontTok", "FRT", bytes32("frt1"));
        address predictedPool = dividendFactory.predictPool(predictedToken);

        vm.prank(attacker);
        address deployedByAttacker = dividendFactory.deployPool(predictedToken);
        assertEq(deployedByAttacker, predictedPool);

        // Second deployPool reverts, while ensurePool is idempotent and returns the exact same pool
        vm.expectRevert(HolderDividendFactory.PoolAlreadyDeployed.selector);
        dividendFactory.deployPool(predictedToken);

        address ensured = dividendFactory.ensurePool(predictedToken);
        assertEq(ensured, predictedPool);
        assertEq(HolderDividendPool(payable(ensured)).launchToken(), predictedToken);
        assertEq(address(HolderDividendPool(payable(ensured)).feeRouter()), address(feeRouter));
    }

    function test_DividendPool_ZeroStakedFeesTrackedNotStranded() public {
        address predictedToken = factory.predictToken(creator, "ZeroStk", "ZST", bytes32("zst1"));
        address poolAddr = dividendFactory.predictPool(predictedToken);

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            "ZeroStk", "ZST", "ipfs://zst", poolAddr, 0, bytes32("zst1"), 0, address(wokb), 500, 0
        );
        positionManager.seedRouter(token, address(swapRouter), 200_000_000 ether);
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));

        // Trading fees arrive while totalStaked == 0
        vm.prank(bob);
        uint256 bobTokens = taxRouter.buyWithOkb{value: 20 ether}(token, 1);
        pool.syncRewards();

        (, uint256 undistributed, uint256 totalReceived,,) = pool.assetState(address(0));
        assertGt(totalReceived, 0);
        assertEq(undistributed, totalReceived);

        // Once bob stakes, undistributed rewards become claimable (not permanently stranded)
        vm.startPrank(bob);
        IERC20(token).approve(address(pool), bobTokens);
        pool.stake(bobTokens);
        uint256 claimed = pool.claim();
        vm.stopPrank();

        assertApproxEqAbs(claimed, totalReceived, 1);
        assertLe(claimed, totalReceived);
    }

    // =========================================================================
    // 4. TAXROUTER ATTACKS
    // =========================================================================

    function test_TaxRouter_StrandedFundsCannotBeDrained() public {
        (address token,) = _launchWokbToken(creator, creator, 300, bytes32("tax1"));

        // Send stray native OKB and stray USDC directly to TaxRouter
        vm.deal(address(taxRouter), 7 ether);
        usdc.mint(address(taxRouter), 12_345e6);

        // Attacker buys and sells through TaxRouter
        vm.prank(attacker);
        uint256 bought = taxRouter.buyWithOkb{value: 2 ether}(token, 1);

        vm.startPrank(attacker);
        IERC20(token).approve(address(taxRouter), bought);
        taxRouter.sellForQuote(token, bought, 1);
        vm.stopPrank();

        // Stranded funds inside TaxRouter remain completely untouched
        assertEq(address(taxRouter).balance, 7 ether);
        assertEq(usdc.balanceOf(address(taxRouter)), 12_345e6);
    }

    function test_TaxRouter_ReentrancyOnSellForQuoteBlocked() public {
        (address token,) = _launchWokbToken(creator, creator, 400, bytes32("tax2"));
        ReentrantTaxSeller seller = new ReentrantTaxSeller(taxRouter);
        vm.deal(address(seller), 5 ether);

        vm.prank(attacker);
        uint256 bought = taxRouter.buyWithOkb{value: 5 ether}(token, 1);
        vm.prank(attacker);
        IERC20(token).transfer(address(seller), bought);

        seller.executeSell(token, bought / 2);
        assertEq(seller.reenterAttempts(), 1);
        assertFalse(seller.reenterSucceeded());
    }

    // =========================================================================
    // 5. DIRECTLAUNCHFACTORY ATTACKS
    // =========================================================================

    function test_Factory_PoolPreInitAtExtremePriceRevertsWithoutFundLoss() public {
        bytes32 salt = bytes32("frontrun-pool");
        address predicted = factory.predictToken(creator, "Victim", "VCT", salt);

        // Attacker pre-creates and initializes the Uniswap V3 pool at a manipulated extreme sqrtPriceX96
        (address t0, address t1) = predicted < address(wokb) ? (predicted, address(wokb)) : (address(wokb), predicted);
        uint160 extremePrice = 79228162514264337593543950336; // 1:1 instead of launch preset price
        address spoofPool = address(new MockV3Pool(t0, t1, 10_000, extremePrice));
        v3Factory.registerPool(t0, t1, 10_000, spoofPool);

        uint256 creatorBalBefore = creator.balance;
        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.PoolPriceMismatch.selector);
        factory.launch{value: 1.01 ether}("Victim", "VCT", "ipfs://vct", creator, 0, salt, 0);

        // Zero funds lost on revert
        assertEq(creator.balance, creatorBalBefore);

        // Victim retries with a fresh salt and succeeds cleanly
        vm.prank(creator);
        (address token, uint256 posId,) =
            factory.launch{value: 0.01 ether}("Victim", "VCT", "ipfs://vct", creator, 0, bytes32("fresh-salt"), 0);
        assertTrue(factory.isLaunchToken(token));
        assertEq(positionManager.ownerOf(posId), address(lpLocker));
    }

    function test_Factory_LaunchFeeAndInputValidationStrict() public {
        // Below launch fee reverts
        vm.prank(attacker);
        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooLow.selector);
        factory.launch{value: 0.0099 ether}("Low", "LOW", "", attacker, 0, bytes32("low"), 0);

        // Excess native OKB on ERC-20 quote launch reverts (cannot strand msg.value)
        vm.prank(attacker);
        vm.expectRevert(DirectLaunchFactory.UnexpectedValue.selector);
        factory.launchQuoted{value: 0.5 ether}("Over", "OVR", "", attacker, 0, bytes32("ovr"), 0, address(usdc), 0, 0);

        // Excess extraTaxBps > 500 reverts
        vm.prank(attacker);
        vm.expectRevert(DirectLaunchFactory.TaxTooHigh.selector);
        factory.launchQuoted{value: 0.01 ether}("HiTax", "HTX", "", attacker, 0, bytes32("htx"), 0, address(wokb), 501, 0);

        // Disallowed quote reverts
        vm.prank(attacker);
        vm.expectRevert(DirectLaunchFactory.QuoteNotAllowed.selector);
        factory.launchQuoted{value: 0.01 ether}(
            "BadQ", "BDQ", "", attacker, 0, bytes32("bdq"), 0, address(0xDEAD), 0, 0
        );

        // feeRecipient == address(0) safely defaults to msg.sender, and treasury gets exact launchFeeOKB
        uint256 treasuryBefore = treasury.balance;
        vm.prank(creator);
        (address tok,,) = factory.launch{value: 0.01 ether}("ZeroRec", "ZRC", "", address(0), 0, bytes32("zrc"), 0);
        assertEq(factory.feeRecipientOf(tok), creator);
        assertEq(treasury.balance, treasuryBefore + 0.01 ether);
    }

    // =========================================================================
    // 6. FUZZ CONSERVATION TESTS
    // =========================================================================

    function testFuzz_FeeRouterSplitConservation(uint96 feeA, uint96 feeB, uint96 feeC) public {
        uint256 a = bound(feeA, 1, 50 ether);
        uint256 b = bound(feeB, 1, 50 ether);
        uint256 c = bound(feeC, 1, 50 ether);

        (address token,) = _launchWokbToken(creator, creator, 0, bytes32("fuzz-fr"));
        vm.deal(address(lpLocker), a + b + c);

        vm.startPrank(address(lpLocker));
        feeRouter.routeFee{value: a}(token, creator);
        feeRouter.routeFee{value: b}(token, creator);
        feeRouter.routeFee{value: c}(token, creator);
        vm.stopPrank();

        uint256 totalIn = a + b + c;
        assertEq(feeRouter.totalFeesCollected(), totalIn);
        assertEq(
            feeRouter.creatorFees(creator) + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB(),
            totalIn
        );
        assertGe(address(feeRouter).balance, totalIn);

        // Claim creator and treasury shares, verify exact conservation
        uint256 cShare = feeRouter.creatorFees(creator);
        uint256 tShare = feeRouter.treasuryFees();
        uint256 bShare = feeRouter.pendingBuybackOKB();

        // Tiny fees can round an individual share down to zero.
        bytes4 nothingToClaim = bytes4(keccak256("NothingToClaim()"));
        vm.prank(creator);
        if (cShare == 0) vm.expectRevert(nothingToClaim);
        feeRouter.claimCreatorFees();
        vm.prank(treasury);
        if (tShare == 0) vm.expectRevert(nothingToClaim);
        feeRouter.claimTreasuryFees();

        assertEq(address(feeRouter).balance, bShare);
        assertEq(cShare + tShare + bShare, totalIn);
    }

    function testFuzz_HolderDividendConservation(uint96 stakeA, uint96 stakeB, uint96 fee1, uint96 fee2) public {
        uint256 sA = bound(stakeA, 1 ether, 10_000_000 ether);
        uint256 sB = bound(stakeB, 1 ether, 10_000_000 ether);
        uint256 f1 = bound(fee1, 1e12, 20 ether);
        uint256 f2 = bound(fee2, 1e12, 20 ether);

        address predictedToken = factory.predictToken(creator, "FuzzDiv", "FDV", bytes32("fdiv"));
        address poolAddr = dividendFactory.predictPool(predictedToken);

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            "FuzzDiv", "FDV", "", poolAddr, 0, bytes32("fdiv"), 0, address(wokb), 0, 0
        );
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));

        positionManager.seedRouter(token, alice, sA);
        positionManager.seedRouter(token, bob, sB);

        vm.startPrank(alice);
        IERC20(token).approve(address(pool), sA);
        pool.stake(sA);
        vm.stopPrank();

        vm.deal(address(lpLocker), f1 + f2);
        vm.prank(address(lpLocker));
        feeRouter.routeFee{value: f1}(token, address(pool));

        vm.startPrank(bob);
        IERC20(token).approve(address(pool), sB);
        pool.stake(sB);
        vm.stopPrank();

        vm.prank(address(lpLocker));
        feeRouter.routeFee{value: f2}(token, address(pool));

        vm.roll(block.number + 2);

        uint256 claimedA = 0;
        uint256 claimedB = 0;
        if (pool.previewPendingRewards(alice, address(0)) > 0) {
            vm.prank(alice);
            claimedA = pool.claim();
        }
        if (pool.previewPendingRewards(bob, address(0)) > 0) {
            vm.prank(bob);
            claimedB = pool.claim();
        }

        (, uint256 undistributed, uint256 totalReceived, uint256 totalClaimed, uint256 accountedBalance) =
            pool.assetState(address(0));

        assertEq(totalClaimed, claimedA + claimedB);
        assertLe(totalClaimed, totalReceived);
        assertLe(totalClaimed + undistributed, totalReceived);
        assertGe(address(pool).balance, accountedBalance);
    }
}

/// @notice Stateful handler driving random adversarial & normal sequences across all 6 OKPad contracts.
contract AdversarialProtocolHandler is Test {
    DirectLaunchFactory public immutable factory;
    FeeRouter public immutable feeRouter;
    LpLocker public immutable lpLocker;
    TaxRouter public immutable taxRouter;
    HolderDividendFactory public immutable dividendFactory;
    MockPositionManager public immutable positionManager;
    MockSwapRouter public immutable swapRouter;
    MockWOKB public immutable wokb;
    MockQuoteERC20 public immutable usdc;

    address public immutable treasury;
    address[] public actors;
    address[] public launchedTokens;
    mapping(address => uint256) public tokenPositionId;
    HolderDividendPool public primaryDivPool;
    address public primaryDivToken;

    uint256 public ghostTotalOkbFeesRouted;
    uint256 public ghostTotalCreatorClaimed;
    uint256 public ghostTotalTreasuryClaimed;

    constructor(
        DirectLaunchFactory factory_,
        FeeRouter feeRouter_,
        LpLocker lpLocker_,
        TaxRouter taxRouter_,
        HolderDividendFactory dividendFactory_,
        MockPositionManager positionManager_,
        MockSwapRouter swapRouter_,
        MockWOKB wokb_,
        MockQuoteERC20 usdc_,
        address treasury_
    ) {
        factory = factory_;
        feeRouter = feeRouter_;
        lpLocker = lpLocker_;
        taxRouter = taxRouter_;
        dividendFactory = dividendFactory_;
        positionManager = positionManager_;
        swapRouter = swapRouter_;
        wokb = wokb_;
        usdc = usdc_;
        treasury = treasury_;

        actors.push(address(0xA11CE));
        actors.push(address(0xB0B));
        actors.push(address(0xCA201));
        actors.push(address(0xD00D));

        for (uint256 i = 0; i < actors.length; i++) {
            vm.deal(actors[i], 1_000 ether);
            usdc.mint(actors[i], 1_000_000e6);
        }

        // Launch primary dividend-backed token
        address predicted = factory.predictToken(actors[0], "InvDiv", "IDV", bytes32("inv-div"));
        address poolAddr = dividendFactory.predictPool(predicted);
        vm.prank(actors[0]);
        (address tok, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "InvDiv", "IDV", "", poolAddr, 0, bytes32("inv-div"), 0, address(wokb), 300, 0
        );
        primaryDivToken = tok;
        primaryDivPool = HolderDividendPool(payable(dividendFactory.deployPool(tok)));
        launchedTokens.push(tok);
        tokenPositionId[tok] = posId;

        positionManager.seedRouter(tok, address(swapRouter), 200_000_000 ether);
        for (uint256 i = 0; i < actors.length; i++) {
            positionManager.seedRouter(tok, actors[i], 10_000_000 ether);
        }
    }

    function launchRandomToken(uint8 actorSeed, uint16 rawTax, bool useUsdc, uint256 saltSeed) external {
        if (launchedTokens.length >= 12) return;
        address launcher = actors[actorSeed % actors.length];
        uint16 taxBps = uint16(bound(rawTax, 0, 500));
        address quote = useUsdc ? address(usdc) : address(wokb);

        vm.prank(launcher);
        (address tok, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            "Rand", "RND", "", launcher, 0, keccak256(abi.encode(saltSeed, launchedTokens.length)), 0, quote, taxBps, 0
        );
        launchedTokens.push(tok);
        tokenPositionId[tok] = posId;
        positionManager.seedRouter(tok, address(swapRouter), 100_000_000 ether);
    }

    function routeNativeFee(uint256 tokenIdx, uint96 rawAmount) external {
        uint256 amt = bound(rawAmount, 1e12, 5 ether);
        address tok = launchedTokens[tokenIdx % launchedTokens.length];
        if (factory.quoteOf(tok) != address(wokb)) tok = primaryDivToken;

        address recipient = factory.feeRecipientOf(tok);
        vm.deal(address(lpLocker), amt);
        vm.prank(address(lpLocker));
        feeRouter.routeFee{value: amt}(tok, recipient);
        ghostTotalOkbFeesRouted += amt;
    }

    function stakeDiv(uint8 actorSeed, uint96 rawAmount) external {
        address user = actors[actorSeed % actors.length];
        uint256 bal = IERC20(primaryDivToken).balanceOf(user);
        if (bal == 0) return;
        uint256 amt = bound(rawAmount, 1, bal);
        vm.startPrank(user);
        IERC20(primaryDivToken).approve(address(primaryDivPool), amt);
        primaryDivPool.stake(amt);
        vm.stopPrank();
    }

    function unstakeDiv(uint8 actorSeed, uint96 rawAmount) external {
        address user = actors[actorSeed % actors.length];
        uint256 staked = primaryDivPool.stakedBalance(user);
        if (staked == 0) return;
        vm.roll(block.number + 1);
        uint256 amt = bound(rawAmount, 1, staked);
        vm.prank(user);
        primaryDivPool.unstake(amt);
    }

    function claimDiv(uint8 actorSeed) external {
        address user = actors[actorSeed % actors.length];
        vm.prank(user);
        try primaryDivPool.claim() {} catch {}
    }

    function claimCreator(uint8 actorSeed) external {
        address user = actors[actorSeed % actors.length];
        uint256 pending = feeRouter.creatorFees(user);
        if (pending == 0) return;
        vm.prank(user);
        feeRouter.claimCreatorFees();
        ghostTotalCreatorClaimed += pending;
    }

    function claimTreasury() external {
        uint256 pending = feeRouter.treasuryFees();
        if (pending == 0) return;
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        ghostTotalTreasuryClaimed += pending;
    }

    function launchedTokenCount() external view returns (uint256) {
        return launchedTokens.length;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }
}

/// @notice Stateful invariant suite proving conservation of funds and permanent LP lock across random adversarial sequences.
contract AdversarialProtocolInvariantTest is StdInvariant, Test {
    address internal treasury = address(0xFEE1);
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal positionManager;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;
    FeeRouter internal feeRouter;
    LpLocker internal lpLocker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;
    AdversarialProtocolHandler internal handler;

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        positionManager = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(address(this), treasury, address(wokb), address(swapRouter), address(v3Factory));
        lpLocker =
            new LpLocker(address(this), address(positionManager), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer2 = new LaunchpadTokenDeployer(address(this));
        factory = new DirectLaunchFactory(
            address(this),
            address(feeRouter),
            address(lpLocker),
            address(positionManager),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer2));
        _tokenDeployer2.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        dividendFactory = new HolderDividendFactory(address(feeRouter), address(factory));

        feeRouter.setWiring(address(factory), address(lpLocker));
        feeRouter.setTaxRouter(address(taxRouter));
        lpLocker.setFactory(address(factory));
        factory.setQuote(address(usdc), true, 6, 32_000e6, 100_000e6, 200_000e6);

        vm.deal(address(swapRouter), 500 ether);
        vm.prank(address(swapRouter));
        wokb.deposit{value: 200 ether}();
        usdc.mint(address(swapRouter), 500_000e6);

        handler = new AdversarialProtocolHandler(
            factory, feeRouter, lpLocker, taxRouter, dividendFactory, positionManager, swapRouter, wokb, usdc, treasury
        );
        targetContract(address(handler));
    }

    /// @notice Every launched LP NFT MUST remain permanently owned by LpLocker.
    function invariant_AllLpNftsForeverOwnedByLocker() public view {
        uint256 count = handler.launchedTokenCount();
        for (uint256 i = 0; i < count; i++) {
            address tok = handler.launchedTokens(i);
            uint256 posId = handler.tokenPositionId(tok);
            assertEq(positionManager.ownerOf(posId), address(lpLocker));
            assertEq(lpLocker.positionOf(tok), posId);
            assertEq(lpLocker.tokenOfPosition(posId), tok);
        }
    }

    /// @notice FeeRouter accounting and native OKB solvency MUST hold under all sequences.
    function invariant_FeeRouterSolvencyAndExactSplit() public view {
        assertEq(feeRouter.totalFeesCollected(), handler.ghostTotalOkbFeesRouted());
        assertEq(
            feeRouter.totalFeesCollected(),
            feeRouter.totalCreatorFeesAccrued() + feeRouter.totalTreasuryFeesAccrued() + feeRouter.pendingBuybackOKB()
                + feeRouter.totalOkbSpentOnBuybacks()
        );

        uint256 pendingCreators = feeRouter.creatorFees(address(handler.primaryDivPool()));
        uint256 actorLen = handler.actorCount();
        for (uint256 i = 0; i < actorLen; i++) {
            pendingCreators += feeRouter.creatorFees(handler.actors(i));
        }

        uint256 totalLiabilities = pendingCreators + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB();
        assertGe(address(feeRouter).balance, totalLiabilities);
    }

    /// @notice HolderDividendPool conservation of funds & stake accounting MUST hold under all sequences.
    function invariant_DividendPoolSolvencyAndStakeConservation() public view {
        HolderDividendPool pool = handler.primaryDivPool();
        (, uint256 undistributed, uint256 totalReceived, uint256 totalClaimed, uint256 accountedBalance) =
            pool.assetState(address(0));

        assertLe(totalClaimed, totalReceived);
        assertLe(totalClaimed + undistributed, totalReceived);
        assertEq(accountedBalance, totalReceived - totalClaimed);
        assertGe(address(pool).balance, accountedBalance);

        uint256 sumStaked = 0;
        uint256 actorLen = handler.actorCount();
        for (uint256 i = 0; i < actorLen; i++) {
            sumStaked += pool.stakedBalance(handler.actors(i));
        }
        assertEq(pool.totalStaked(), sumStaked);
        assertGe(IERC20(handler.primaryDivToken()).balanceOf(address(pool)), sumStaked);
    }
}
