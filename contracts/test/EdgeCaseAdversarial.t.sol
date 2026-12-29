// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {ReferralVault} from "../src/ReferralVault.sol";
import {IReferralVault} from "../src/interfaces/IReferralVault.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {IHolderDividendFactory} from "../src/interfaces/IHolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {MockWOKB, MockQuoteERC20, MockV3Factory, MockPositionManager, MockSwapRouter} from "./helpers/OKPadMocks.sol";

/// @notice Native-OKB receiver that tries to re-enter FeeRouter / HolderDividendPool from its receive hook.
contract ReentrantNativeReceiver {
    FeeRouter public feeRouter;
    HolderDividendPool public pool;
    uint256 public attempts;
    uint256 public successfulReentries;
    bool public attackPool;

    constructor(FeeRouter feeRouter_) {
        feeRouter = feeRouter_;
    }

    function setRouter(FeeRouter feeRouter_) external {
        feeRouter = feeRouter_;
    }

    function setPool(HolderDividendPool pool_) external {
        pool = pool_;
        attackPool = true;
    }

    function claimCreator() external {
        feeRouter.claimCreatorFees();
    }

    function claimTreasury() external {
        feeRouter.claimTreasuryFees();
    }

    function claimDividend() external returns (uint256) {
        return pool.claim();
    }

    receive() external payable {
        if (attempts >= 2) return;
        attempts += 1;
        if (attackPool) {
            try pool.claim() returns (uint256) {
                successfulReentries += 1;
            } catch {}
            try pool.syncRewards() returns (uint256) {
                successfulReentries += 1;
            } catch {}
            try pool.claimFor(address(this)) returns (uint256) {
                successfulReentries += 1;
            } catch {}
            return;
        }
        try feeRouter.claimCreatorFees() {
            successfulReentries += 1;
        } catch {}
        try feeRouter.claimTreasuryFees() {
            successfulReentries += 1;
        } catch {}
        try feeRouter.claimCreatorFeesQuote(address(0)) {
            successfulReentries += 1;
        } catch {}
    }
}

/// @notice ERC-20 with a transfer hook that lets a malicious recipient re-enter quote claims.
contract CallbackQuoteERC20 {
    string public name = "Callback Quote";
    string public symbol = "CBQ";
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    FeeRouter public feeRouter;
    address public watched;
    bool public armed;
    uint256 public hookCalls;
    uint256 public successfulReentries;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function arm(FeeRouter feeRouter_, address watched_) external {
        feeRouter = feeRouter_;
        watched = watched_;
        armed = true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        if (armed && to == watched && from == address(feeRouter)) {
            hookCalls += 1;
            armed = false;
            try feeRouter.claimCreatorFeesQuote(address(this)) {
                successfulReentries += 1;
            } catch {}
            try feeRouter.claimTreasuryFeesQuote(address(this)) {
                successfulReentries += 1;
            } catch {}
        }
    }
}

/// @title EdgeCaseAdversarialTest
/// @notice Adversarial and boundary tests for FeeRouter, HolderDividendPool, HolderDividendFactory,
///         TaxRouter, LpLocker and ReferralVault. Fully local: mock Uniswap V3 periphery, no forks,
///         no broadcasts.
contract EdgeCaseAdversarialTest is Test {
    MockWOKB internal wokb;
    MockQuoteERC20 internal usdc6;
    MockQuoteERC20 internal wbtc8;
    MockQuoteERC20 internal quote18;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;
    ReferralVault internal referralVault;

    address internal owner = address(this);
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC0FFEE);
    address internal trader = address(0x7ADE);
    address internal stranger = address(0xBADBAD);
    address internal referrer = address(0x2EFE22E2);

    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCA201);
    address internal dave = address(0xDA7E);
    address internal erin = address(0xE217);

    address internal nativeToken;
    uint256 internal nativePositionId;
    address internal token6;
    uint256 internal position6;
    address internal token8;
    uint256 internal position8;
    address internal token18;
    uint256 internal position18;

    uint256 internal saltNonce;

    function setUp() public {
        vm.warp(1_790_000_000);
        vm.roll(5_000);

        wokb = new MockWOKB();
        usdc6 = new MockQuoteERC20("USD Coin", "USDC", 6);
        wbtc8 = new MockQuoteERC20("Wrapped BTC", "WBTC", 8);
        quote18 = new MockQuoteERC20("Wrapped OKB-like", "Q18", 18);
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));

        factory.setQuote(address(usdc6), true, 6, 3_000e6, 9_375e6, 18_750e6);
        factory.setQuote(address(wbtc8), true, 8, 3_000e8, 9_375e8, 18_750e8);
        factory.setQuote(address(quote18), true, 18, 3_000 ether, 9_375 ether, 18_750 ether);

        dividendFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );
        dividendFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(dividendFactory));
        referralVault = new ReferralVault(owner, 2_000);

        vm.deal(creator, 100 ether);
        vm.deal(trader, 100 ether);
        vm.deal(address(wokb), 1_000 ether);

        (nativeToken, nativePositionId) = _launch(address(wokb), creator, 300);
        (token6, position6) = _launch(address(usdc6), creator, 100);
        (token8, position8) = _launch(address(wbtc8), creator, 100);
        (token18, position18) = _launch(address(quote18), creator, 100);

        vm.prank(address(npm));
        IERC20(nativeToken).transfer(trader, 1_000_000 ether);
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _launch(address quote, address feeRecipient, uint16 taxBps)
        internal
        returns (address token, uint256 positionId)
    {
        saltNonce += 1;
        vm.prank(creator);
        (token, positionId,) = factory.launchQuoted{value: 0.01 ether}(
            "Edge Token", "EDGE", "ipfs://edge", feeRecipient, 0, bytes32(saltNonce), 0, quote, taxBps, 0
        );
    }

    function _routeNative(address token, address recipient, uint256 amount) internal {
        vm.deal(address(locker), address(locker).balance + amount);
        vm.prank(address(locker));
        feeRouter.routeFee{value: amount}(token, recipient);
    }

    function _routeQuote(address token, address recipient, MockQuoteERC20 quote, uint256 amount) internal {
        quote.mint(address(locker), amount);
        vm.startPrank(address(locker));
        quote.approve(address(feeRouter), amount);
        feeRouter.routeFeeToken(token, recipient, address(quote), amount);
        vm.stopPrank();
    }

    function _assertNativeConserved() internal view {
        uint256 accounted = feeRouter.creatorFees(creator) + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB();
        // Other recipients (dividend pools) are not used in native dust tests.
        assertEq(address(feeRouter).balance, accounted, "native balance must equal accounted buckets");
    }

    function _deployDividendPool(address quote) internal returns (address token, HolderDividendPool pool) {
        saltNonce += 1;
        bytes32 salt = bytes32(saltNonce);
        address predictedToken = factory.predictToken(creator, "Div Token", "DIV", salt);
        address predictedPool = dividendFactory.predictPool(predictedToken);
        vm.prank(creator);
        (token,,) = factory.launchQuoted{value: 0.01 ether}(
            "Div Token", "DIV", "ipfs://div", predictedPool, 0, salt, 0, quote, 0, 0
        );
        assertEq(token, predictedToken, "predicted launch token");
        pool = HolderDividendPool(payable(dividendFactory.poolOf(token)));
        assertEq(address(pool), predictedPool, "predicted pool");
        assertEq(factory.feeRecipientOf(token), address(pool), "pool is fee recipient");
    }

    function _hold(address token, address user, uint256 amount) internal {
        vm.prank(address(npm));
        IERC20(token).transfer(user, amount);
    }

    function _claimDividend(HolderDividendPool pool, address user) internal returns (uint256) {
        vm.prank(user);
        return pool.claim();
    }

    // ---------------------------------------------------------------------
    // 1. Dust fee routing
    // ---------------------------------------------------------------------

    function test_Dust_NativeRouteFee_1_2_9_Wei_ZeroLoss() public {
        uint256[3] memory dust = [uint256(1), 2, 9];
        uint256 sumCreator;
        uint256 sumTreasury;
        uint256 sumBuyback;
        uint256 sumTotal;

        for (uint256 i = 0; i < dust.length; i++) {
            uint256 amount = dust[i];
            (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amount);
            assertEq(c + t + b, amount, "split conserves dust");

            uint256 cBefore = feeRouter.creatorFees(creator);
            uint256 tBefore = feeRouter.treasuryFees();
            uint256 bBefore = feeRouter.pendingBuybackOKB();

            _routeNative(nativeToken, creator, amount);

            assertEq(feeRouter.creatorFees(creator) - cBefore, c);
            assertEq(feeRouter.treasuryFees() - tBefore, t);
            assertEq(feeRouter.pendingBuybackOKB() - bBefore, b);
            _assertNativeConserved();

            sumCreator += c;
            sumTreasury += t;
            sumBuyback += b;
            sumTotal += amount;
        }

        // 1 wei -> (1,0,0); 2 wei -> (2,0,0); 9 wei -> (8,0,1)
        assertEq(sumCreator, 11);
        assertEq(sumTreasury, 0);
        assertEq(sumBuyback, 1);
        assertEq(sumTotal, 12);
        assertEq(feeRouter.totalFeesCollected(), 12);
        assertEq(feeRouter.totalCreatorFeesAccrued(), 11);

        uint256 before = creator.balance;
        vm.prank(creator);
        feeRouter.claimCreatorFees();
        assertEq(creator.balance - before, 11, "creator receives every dust wei");
        assertEq(address(feeRouter).balance, 1, "buyback dust remains accounted");
        assertEq(feeRouter.pendingBuybackOKB(), 1);
    }

    function test_Dust_QuoteRouteFeeToken_1_2_9_Units_ZeroLoss() public {
        uint256[3] memory dust = [uint256(1), 2, 9];
        MockQuoteERC20[3] memory quotes = [usdc6, wbtc8, quote18];
        address[3] memory tokens = [token6, token8, token18];

        for (uint256 q = 0; q < quotes.length; q++) {
            uint256 total;
            for (uint256 i = 0; i < dust.length; i++) {
                _routeQuote(tokens[q], creator, quotes[q], dust[i]);
                total += dust[i];
            }
            uint256 c = feeRouter.creatorFeesQuote(creator, address(quotes[q]));
            uint256 t = feeRouter.treasuryFeesQuote(address(quotes[q]));
            uint256 b = feeRouter.pendingBuybackQuote(address(quotes[q]));
            assertEq(c + t + b, total, "quote dust fully accounted");
            assertEq(quotes[q].balanceOf(address(feeRouter)), total, "quote balance equals routed dust");
            assertEq(c, 11);
            assertEq(b, 1);

            uint256 before = quotes[q].balanceOf(creator);
            vm.prank(creator);
            feeRouter.claimCreatorFeesQuote(address(quotes[q]));
            assertEq(quotes[q].balanceOf(creator) - before, 11);
            assertEq(quotes[q].balanceOf(address(feeRouter)), 1);
        }
    }

    function testFuzz_Dust_SplitNeverLosesWei(uint256 amount) public view {
        amount = bound(amount, 1, 1e30);
        (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amount);
        assertEq(c + t + b, amount);
        assertGe(c * 10_000, amount * 7_000, "creator never below 70%");
        assertLe(t * 10_000, amount * 1_000);
        assertLe(b * 10_000, amount * 2_000);
    }

    function test_Dust_ZeroFeeReverts() public {
        vm.deal(address(locker), 1);
        vm.prank(address(locker));
        vm.expectRevert(FeeRouter.ZeroFee.selector);
        feeRouter.routeFee{value: 0}(nativeToken, creator);

        vm.prank(address(locker));
        vm.expectRevert(FeeRouter.ZeroFee.selector);
        feeRouter.routeFeeToken(token6, creator, address(usdc6), 0);
    }

    // ---------------------------------------------------------------------
    // 2. Multi-staker HolderDividendPool fairness
    // ---------------------------------------------------------------------

    function _fairnessScenario(uint256 n) internal {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        address[5] memory users = [alice, bob, carol, dave, erin];
        uint256[] memory holdAmt = new uint256[](n);
        uint256[] memory earned = new uint256[](n);
        uint256 totalRewards;

        for (uint256 i = 0; i < n; i++) {
            holdAmt[i] = (i + 1) * 1_000 ether;
            _hold(token, users[i], holdAmt[i]);

            // A freshly joined holder must not be entitled to rewards accrued in prior rounds.
            if (i > 0) {
                assertEq(pool.pendingRewards(users[i]), 0, "late joiner gets no past rewards");
            }

            // Hold for a full round so all currently active holders share equal holding time this round.
            vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());

            uint256 fee = (i + 1) * 1 ether + 7; // odd amounts to exercise rounding
            _routeNative(token, address(pool), fee);
            (uint256 creatorShare,,) = feeRouter.previewSplit(fee);
            pool.syncRewards();
            totalRewards += creatorShare;

            uint256 activeSupply;
            for (uint256 j = 0; j <= i; j++) {
                activeSupply += holdAmt[j];
            }
            for (uint256 j = 0; j <= i; j++) {
                uint256 expected = (creatorShare * holdAmt[j]) / activeSupply;
                uint256 pending = pool.pendingRewards(users[j]);
                assertApproxEqAbs(pending - earned[j], expected, n, "pro-rata share within rounding");
            }
            for (uint256 j = 0; j <= i; j++) {
                earned[j] = pool.pendingRewards(users[j]);
            }

            // Staggered partial sell by the first holder after the second round.
            if (i == 1 && n > 2) {
                uint256 half = holdAmt[0] / 2;
                vm.prank(users[0]);
                IERC20(token).transfer(address(npm), half);
                holdAmt[0] -= half;
            }
        }

        uint256 paidTotal;
        for (uint256 i = 0; i < n; i++) {
            uint256 before = users[i].balance;
            uint256 paid = _claimDividend(pool, users[i]);
            assertEq(users[i].balance - before, paid);
            assertEq(paid, earned[i], "claim pays exactly the accounted pending amount");
            paidTotal += paid;

            vm.prank(users[i]);
            vm.expectRevert(IHolderDividendPool.NothingToClaim.selector);
            pool.claim();
        }

        assertLe(paidTotal, totalRewards, "never pays more than received");
        (,,,,,,, uint256 received, uint256 claimed,) = pool.streamInfo();
        assertEq(received, totalRewards);
        assertEq(claimed, paidTotal);
        assertGe(address(pool).balance, received - claimed, "pool stays solvent");
        assertLe(totalRewards - paidTotal, n * n + n, "rounding dust bounded and retained");
    }

    function test_Fairness_TwoStakers_Staggered() public {
        _fairnessScenario(2);
    }

    function test_Fairness_ThreeStakers_Staggered() public {
        _fairnessScenario(3);
    }

    function test_Fairness_FiveStakers_Staggered() public {
        _fairnessScenario(5);
    }

    function test_Fairness_RestakeAfterFullExit() public {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        _hold(token, alice, 1_000 ether);
        _hold(token, bob, 1_000 ether);

        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether); // 7 OKB to pool
        pool.syncRewards();
        assertApproxEqAbs(pool.pendingRewards(alice), 3.5 ether, 1);

        // Alice exits fully after round 1; her already-settled round 1 rewards survive the exit.
        vm.prank(alice);
        IERC20(token).transfer(address(npm), 1_000 ether);
        assertEq(pool.eligibleBalance(alice), 0);
        assertApproxEqAbs(pool.pendingRewards(alice), 3.5 ether, 1);

        // Rewards while Alice is out go entirely to Bob.
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        assertApproxEqAbs(pool.pendingRewards(alice), 3.5 ether, 1, "alice earns nothing while out");
        assertApproxEqAbs(pool.pendingRewards(bob), 10.5 ether, 2, "bob earns all of round 2");

        // Alice re-enters and holds for round 3 -> earns pro-rata again.
        _hold(token, alice, 1_000 ether);
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        assertApproxEqAbs(pool.pendingRewards(alice), 7 ether, 2);
        assertApproxEqAbs(pool.pendingRewards(bob), 14 ether, 3);
    }

    function test_Fairness_RewardsWhileNoStakersAreHeldThenDistributed() public {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        (,,,,,, uint256 undistributed,,,) = pool.streamInfo();
        assertEq(undistributed, 7 ether, "held while nobody holds");

        _hold(token, alice, 500 ether);
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());

        // Bob joins right before round close (0 holding time in this round)
        _hold(token, bob, 500 ether);
        pool.syncRewards();
        (,,,,,, undistributed,,,) = pool.streamInfo();
        assertEq(undistributed, 0);
        assertApproxEqAbs(pool.pendingRewards(alice), 7 ether, 1);
        assertEq(pool.pendingRewards(bob), 0, "later joiner cannot capture held rewards");

        // New rewards after both hold for a full round split evenly.
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        assertApproxEqAbs(pool.pendingRewards(alice), 10.5 ether, 2);
        assertApproxEqAbs(pool.pendingRewards(bob), 3.5 ether, 1);
        assertApproxEqAbs(_claimDividend(pool, alice) + _claimDividend(pool, bob), 14 ether, 3);
    }

    function test_Fairness_SameBlockUnstakeBlockedAndZeroAmountsRevert() public {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        _hold(token, alice, 10 ether);
        _hold(token, bob, 10 ether);

        // Same-block full exit forfeits round weight so flash-loan holder gets 0
        vm.prank(alice);
        IERC20(token).transfer(address(npm), 10 ether);
        assertEq(pool.eligibleBalance(alice), 0);

        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        assertEq(pool.pendingRewards(alice), 0, "full exit forfeited weight");
        assertApproxEqAbs(pool.pendingRewards(bob), 7 ether, 1, "remaining holder gets full round");

        vm.prank(alice);
        vm.expectRevert(IHolderDividendPool.NothingToClaim.selector);
        pool.claim();
    }

    function test_Fairness_QuoteDividendsSixDecimals() public {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(usdc6));
        _hold(token, alice, 3_000 ether);
        _hold(token, bob, 1_000 ether);

        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeQuote(token, address(pool), usdc6, 2_000_003); // odd amount above minRoundReward (0.75 USDC)
        (uint256 creatorShare,,) = feeRouter.previewSplit(2_000_003);
        pool.syncRewards();

        vm.prank(alice);
        uint256 a = pool.claim();
        vm.prank(bob);
        uint256 b = pool.claim();
        assertApproxEqAbs(a, (creatorShare * 3) / 4, 2);
        assertApproxEqAbs(b, creatorShare / 4, 2);
        assertLe(a + b, creatorShare);
        assertEq(usdc6.balanceOf(alice), a);
        assertEq(usdc6.balanceOf(bob), b);
    }

    // ---------------------------------------------------------------------
    // 3. Reentrancy
    // ---------------------------------------------------------------------

    function test_Reentrancy_ClaimCreatorFeesBlocked() public {
        ReentrantNativeReceiver evil = new ReentrantNativeReceiver(feeRouter);
        (address token,) = _launch(address(wokb), address(evil), 0);
        _routeNative(token, address(evil), 10 ether);

        uint256 routerBefore = address(feeRouter).balance;
        evil.claimCreator();

        assertGt(evil.attempts(), 0, "receive hook ran");
        assertEq(evil.successfulReentries(), 0, "no reentrant claim succeeded");
        assertEq(address(evil).balance, 7 ether, "paid exactly once");
        assertEq(routerBefore - address(feeRouter).balance, 7 ether);
        assertEq(feeRouter.creatorFees(address(evil)), 0);

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        evil.claimCreator();
    }

    function test_Reentrancy_ClaimTreasuryFeesBlocked() public {
        ReentrantNativeReceiver evilTreasury = new ReentrantNativeReceiver(feeRouter);
        FeeRouter router =
            new FeeRouter(owner, address(evilTreasury), address(wokb), address(swapRouter), address(v3Factory));
        evilTreasury.setRouter(router);

        router.setWiring(address(factory), address(locker));
        _routeNativeVia(router, nativeToken, creator, 10 ether);
        assertEq(router.treasuryFees(), 1 ether);

        evilTreasury.claimTreasury();
        assertGt(evilTreasury.attempts(), 0, "receive hook ran");
        assertEq(evilTreasury.successfulReentries(), 0, "no reentrant claim succeeded");
        assertEq(address(evilTreasury).balance, 1 ether, "treasury paid exactly once");
        assertEq(router.treasuryFees(), 0);

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        evilTreasury.claimTreasury();
    }

    function _routeNativeVia(FeeRouter router, address token, address recipient, uint256 amount) internal {
        vm.deal(address(locker), address(locker).balance + amount);
        vm.prank(address(locker));
        router.routeFee{value: amount}(token, recipient);
    }

    function test_Reentrancy_HolderDividendPoolClaimBlocked() public {
        (address token, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        ReentrantNativeReceiver evil = new ReentrantNativeReceiver(feeRouter);
        evil.setPool(pool);
        _hold(token, address(evil), 1_000 ether);
        _hold(token, bob, 1_000 ether);

        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(token, address(pool), 10 ether);
        pool.syncRewards();
        uint256 paid = evil.claimDividend();

        assertApproxEqAbs(paid, 3.5 ether, 1);
        assertGt(evil.attempts(), 0, "receive hook ran");
        assertEq(evil.successfulReentries(), 0, "no reentrant dividend claim succeeded");
        assertApproxEqAbs(address(evil).balance, 3.5 ether, 1);
        assertApproxEqAbs(_claimDividend(pool, bob), 3.5 ether, 1, "honest staker unaffected");
        assertGe(address(pool).balance, 0);
    }

    function test_Reentrancy_QuoteClaimCallbackBlocked() public {
        CallbackQuoteERC20 cb = new CallbackQuoteERC20(6);
        factory.setQuote(address(cb), true, 6, 3_000e6, 9_375e6, 18_750e6);
        (address token,) = _launch(address(cb), creator, 0);

        cb.mint(address(locker), 1_000_000);
        vm.startPrank(address(locker));
        cb.approve(address(feeRouter), 1_000_000);
        feeRouter.routeFeeToken(token, creator, address(cb), 1_000_000);
        vm.stopPrank();
        assertEq(feeRouter.creatorFeesQuote(creator, address(cb)), 700_000);

        cb.arm(feeRouter, creator);
        vm.prank(creator);
        feeRouter.claimCreatorFeesQuote(address(cb));

        assertEq(cb.hookCalls(), 1, "callback fired");
        assertEq(cb.successfulReentries(), 0, "callback reentry failed");
        assertEq(cb.balanceOf(creator), 700_000, "paid exactly once");
        assertEq(cb.balanceOf(address(feeRouter)), 300_000);
    }

    // ---------------------------------------------------------------------
    // 4. Multi-decimal quote tokens
    // ---------------------------------------------------------------------

    function test_MultiDecimal_RouteAndClaimCreatorQuote() public {
        MockQuoteERC20[3] memory quotes = [usdc6, wbtc8, quote18];
        address[3] memory tokens = [token6, token8, token18];
        uint256[3] memory units = [uint256(1e6), 1e8, 1e18];
        uint8[3] memory decs = [uint8(6), 8, 18];

        for (uint256 i = 0; i < 3; i++) {
            assertEq(quotes[i].decimals(), decs[i]);
            uint256 amount = 1_234_567 * units[i] / 1e6 + 3;
            _routeQuote(tokens[i], creator, quotes[i], amount);
            (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amount);
            assertEq(feeRouter.creatorFeesQuote(creator, address(quotes[i])), c);
            assertEq(feeRouter.treasuryFeesQuote(address(quotes[i])), t);
            assertEq(feeRouter.pendingBuybackQuote(address(quotes[i])), b);
            assertEq(c + t + b, amount);

            uint256 before = quotes[i].balanceOf(creator);
            vm.prank(creator);
            feeRouter.claimCreatorFeesQuote(address(quotes[i]));
            assertEq(quotes[i].balanceOf(creator) - before, c);

            vm.prank(treasury);
            feeRouter.claimTreasuryFeesQuote(address(quotes[i]));
            assertEq(quotes[i].balanceOf(treasury), t);
            assertEq(quotes[i].balanceOf(address(feeRouter)), b);
        }
        // Native accounting untouched by quote routing.
        assertEq(feeRouter.totalFeesCollected(), 0);
    }

    function test_MultiDecimal_QuoteMismatchAndWokbRejected() public {
        usdc6.mint(address(locker), 100e6);
        vm.startPrank(address(locker));
        usdc6.approve(address(feeRouter), 100e6);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.routeFeeToken(token8, creator, address(usdc6), 100e6);

        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.routeFeeToken(nativeToken, creator, address(wokb), 1);

        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        feeRouter.routeFeeToken(token6, creator, address(0), 1);
        vm.stopPrank();
    }

    function test_MultiDecimal_LpLockerRoutesQuoteFeesPerDecimal() public {
        MockQuoteERC20[3] memory quotes = [usdc6, wbtc8, quote18];
        address[3] memory tokens = [token6, token8, token18];
        uint256[3] memory ids = [position6, position8, position18];
        uint256[3] memory units = [uint256(1e6), 1e8, 1e8 * 1e10];

        for (uint256 i = 0; i < 3; i++) {
            uint256 fees = 5 * units[i] + 9;
            quotes[i].mint(address(npm), fees);
            (,, address token0,,,,,,,,,) = npm.positions(ids[i]);
            if (token0 == address(quotes[i])) {
                npm.accrueFees(ids[i], uint128(fees), 0);
            } else {
                npm.accrueFees(ids[i], 0, uint128(fees));
            }
            assertEq(locker.collectFeesForToken(tokens[i]), 0);
            (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(fees);
            assertEq(feeRouter.creatorFeesQuote(creator, address(quotes[i])), c);
            assertEq(feeRouter.treasuryFeesQuote(address(quotes[i])), t);
            assertEq(feeRouter.pendingBuybackQuote(address(quotes[i])), b);
            assertEq(quotes[i].balanceOf(address(feeRouter)), fees);
            assertEq(npm.ownerOf(ids[i]), address(locker), "LP NFT stays locked");
        }
    }

    function test_MultiDecimal_TaxRouterQuoteTaxDustAndNormal() public {
        npm.seedRouter(token8, address(swapRouter), 100_000_000 ether);
        wbtc8.mint(address(swapRouter), 100e8);

        // Zero-tax launch: tax is 0, fee routing is skipped, and the buy must not revert.
        (address zeroTaxToken,) = _launch(address(wbtc8), creator, 0);
        npm.seedRouter(zeroTaxToken, address(swapRouter), 100_000_000 ether);
        wbtc8.mint(trader, 50_000);
        vm.startPrank(trader);
        wbtc8.approve(address(taxRouter), 50_000);
        uint256 out = taxRouter.buyWithQuote(zeroTaxToken, 50_000, 1);
        vm.stopPrank();
        assertGt(out, 0);
        assertEq(wbtc8.balanceOf(address(feeRouter)), 0);

        // Native dust buy: 9 wei at 300 bps -> tax rounds to 0, must not revert.
        npm.seedRouter(nativeToken, address(swapRouter), 100_000_000 ether);
        vm.prank(trader);
        assertGt(taxRouter.buyWithOkb{value: 9}(nativeToken, 1), 0);
        assertEq(feeRouter.totalFeesCollected(), 0);

        uint256 quoteIn = 2e8 + 9;
        wbtc8.mint(trader, quoteIn);
        vm.startPrank(trader);
        wbtc8.approve(address(taxRouter), quoteIn);
        taxRouter.buyWithQuote(token8, quoteIn, 1);
        vm.stopPrank();
        uint256 tax = (quoteIn * 100) / 10_000;
        (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(tax);
        assertEq(feeRouter.creatorFeesQuote(creator, address(wbtc8)), c);
        assertEq(feeRouter.treasuryFeesQuote(address(wbtc8)), t);
        assertEq(feeRouter.pendingBuybackQuote(address(wbtc8)), b);
        assertEq(wbtc8.balanceOf(address(feeRouter)), tax);
        assertEq(wbtc8.balanceOf(address(taxRouter)), 0, "tax router holds no quote");
    }

    // ---------------------------------------------------------------------
    // 5. Unauthorized callers and zero-address guards
    // ---------------------------------------------------------------------

    function test_Unauthorized_FeeRouterAdminAndSources() public {
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        feeRouter.setWiring(stranger, stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        feeRouter.setTaxRouter(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        feeRouter.setAndLockMainToken(nativeToken);

        vm.deal(stranger, 1 ether);
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFee{value: 1 ether}(nativeToken, creator);
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFeeToken(token6, creator, address(usdc6), 1);

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFeesQuote(address(usdc6));

        // Non-recipient "creator" claim: nothing accrued for the stranger.
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFeesQuote(address(usdc6));
        vm.stopPrank();

        // Owner cannot rewire after lock.
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(address(factory), address(locker));
        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(address(taxRouter));
    }

    function test_Unauthorized_RouteFeeRecipientMismatchAndUnknownToken() public {
        vm.deal(address(locker), 2 ether);
        vm.startPrank(address(locker));
        vm.expectRevert(FeeRouter.RecipientMismatch.selector);
        feeRouter.routeFee{value: 1 ether}(nativeToken, stranger);
        vm.expectRevert(FeeRouter.RecipientMismatch.selector);
        feeRouter.routeFee{value: 1 ether}(nativeToken, address(0));
        vm.expectRevert(FeeRouter.UnknownToken.selector);
        feeRouter.routeFee{value: 1 ether}(stranger, stranger);
        vm.stopPrank();
    }

    function test_Unauthorized_ZeroAddressGuards() public {
        vm.expectRevert(FeeRouter.ZeroAddress.selector);
        new FeeRouter(owner, address(0), address(wokb), address(swapRouter), address(v3Factory));
        vm.expectRevert(FeeRouter.ZeroAddress.selector);
        new FeeRouter(owner, treasury, address(0), address(swapRouter), address(v3Factory));

        vm.expectRevert(LpLocker.ZeroAddress.selector);
        new LpLocker(owner, address(0), address(wokb), address(swapRouter), address(feeRouter));

        vm.expectRevert(TaxRouter.ZeroAddress.selector);
        new TaxRouter(address(0), address(feeRouter), address(swapRouter), address(wokb));

        vm.expectRevert(IHolderDividendFactory.ZeroAddress.selector);
        new HolderDividendFactory(owner, address(0), address(factory), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb));
        vm.expectRevert(IHolderDividendFactory.ZeroAddress.selector);
        new HolderDividendFactory(owner, address(feeRouter), address(0), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb));
        vm.expectRevert(IHolderDividendFactory.ZeroAddress.selector);
        dividendFactory.predictPool(address(0));
        vm.prank(address(factory));
        vm.expectRevert(IHolderDividendFactory.ZeroAddress.selector);
        dividendFactory.deployPoolForLaunch(address(0), address(1), address(wokb));

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new ReferralVault(address(0), 2_000);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new FeeRouter(address(0), treasury, address(wokb), address(swapRouter), address(v3Factory));
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.setAuthorizedRouter(address(0), true);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.bindReferrer(address(0));
    }

    function test_Unauthorized_LpLockerAndHolderDividendFactory() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        locker.setFactory(stranger);

        vm.prank(stranger);
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        locker.lockPosition(nativeToken, nativePositionId);

        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        locker.setFactory(address(factory));

        vm.expectRevert(LpLocker.UnknownToken.selector);
        locker.collectFees(nativePositionId + 1_000);

        vm.prank(stranger);
        vm.expectRevert(IHolderDividendFactory.OnlyLaunchFactory.selector);
        dividendFactory.deployPoolForLaunch(nativeToken, address(1), address(wokb));

        HolderDividendPool impl = HolderDividendPool(payable(dividendFactory.poolImplementation()));
        address[] memory empty = new address[](0);
        vm.prank(stranger);
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        impl.initialize(nativeToken, address(0), address(1), address(feeRouter), address(factory), empty);

        (, HolderDividendPool pool) = _deployDividendPool(address(wokb));
        vm.prank(stranger);
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        pool.initialize(nativeToken, address(0), address(1), address(feeRouter), address(factory), empty);

        vm.prank(stranger);
        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.excludeV3Pool(address(1));
        vm.prank(stranger);
        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.setExcludedContract(address(1), true);
    }

    function test_Unauthorized_TaxRouterUnknownTokenAndZeroAmounts() public {
        vm.prank(trader);
        vm.expectRevert(TaxRouter.NativeMismatch.selector);
        taxRouter.buyWithOkb{value: 1 ether}(stranger, 0);

        vm.startPrank(trader);
        IERC20(nativeToken).approve(address(taxRouter), 1 ether);
        vm.expectRevert(TaxRouter.UnknownToken.selector);
        taxRouter.sellForQuote(stranger, 1 ether, 0);
        vm.stopPrank();

        vm.prank(trader);
        vm.expectRevert(TaxRouter.ZeroAmount.selector);
        taxRouter.sellForQuote(nativeToken, 0, 0);

        vm.prank(trader);
        vm.expectRevert(TaxRouter.NativeMismatch.selector);
        taxRouter.buyWithOkb{value: 1 ether}(token6, 0);

        vm.prank(trader);
        vm.expectRevert(TaxRouter.ZeroAmount.selector);
        taxRouter.buyWithQuote(token6, 0, 0);
    }

    // ---------------------------------------------------------------------
    // 6. ReferralVault
    // ---------------------------------------------------------------------

    function test_Referral_SelfReferralAndZeroReferrerRejected() public {
        vm.prank(trader);
        vm.expectRevert(IReferralVault.SelfReferral.selector);
        referralVault.bindReferrer(trader);

        vm.prank(trader);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.bindReferrer(address(0));

        referralVault.setAuthorizedRouter(address(taxRouter), true);
        vm.startPrank(address(taxRouter));
        vm.expectRevert(IReferralVault.SelfReferral.selector);
        referralVault.recordReferral(trader, trader);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.recordReferral(trader, address(0));
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.recordReferral(address(0), referrer);
        vm.stopPrank();

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.UnauthorizedRouter.selector, stranger));
        referralVault.recordReferral(trader, referrer);

        assertEq(referralVault.referrerOf(trader), address(0));
        assertEq(referralVault.referralCount(referrer), 0);
    }

    function test_Referral_ZeroReferrerAccrualIsNoOpOrReverts() public {
        // ERC-20 path: unbound trader -> returns 0 and pulls nothing.
        usdc6.mint(stranger, 100e6);
        vm.startPrank(stranger);
        usdc6.approve(address(referralVault), 100e6);
        uint256 accrued = referralVault.accrueFee(trader, address(usdc6), 100e6);
        vm.stopPrank();
        assertEq(accrued, 0);
        assertEq(usdc6.balanceOf(address(referralVault)), 0);
        assertEq(usdc6.balanceOf(stranger), 100e6);

        // Native path: unbound trader -> reverts NoReferrerBound.
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.NoReferrerBound.selector, trader));
        referralVault.accrueNativeFee{value: 0.1 ether}(trader);

        vm.prank(stranger);
        vm.expectRevert(IReferralVault.ZeroAddress.selector);
        referralVault.accrueNativeFee{value: 0.1 ether}(address(0));

        vm.prank(stranger);
        vm.expectRevert(IReferralVault.InvalidToken.selector);
        referralVault.accrueFee(trader, address(0), 1);

        // Direct native sends are disabled.
        vm.prank(stranger);
        (bool ok,) = address(referralVault).call{value: 1}("");
        assertFalse(ok);
    }

    function test_Referral_BindingIsFirstTouchAndCircularRejected() public {
        vm.prank(trader);
        referralVault.bindReferrer(referrer);
        assertEq(referralVault.referrerOf(trader), referrer);
        assertEq(referralVault.referralCount(referrer), 1);

        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferrerAlreadyBound.selector, trader, referrer));
        referralVault.bindReferrer(stranger);

        vm.prank(referrer);
        vm.expectRevert(abi.encodeWithSelector(IReferralVault.CircularReferral.selector, referrer, trader));
        referralVault.bindReferrer(trader);
        assertEq(referralVault.referrerOf(referrer), address(0));
    }

    function test_Referral_MultiClaimAccountingAcrossAssets() public {
        vm.prank(trader);
        referralVault.bindReferrer(referrer);
        vm.prank(bob);
        referralVault.bindReferrer(referrer);

        MockQuoteERC20[2] memory quotes = [usdc6, wbtc8];
        uint256[2] memory expected = [uint256(0), 0];

        for (uint256 round = 0; round < 3; round++) {
            for (uint256 q = 0; q < 2; q++) {
                uint256 fee = (round + 1) * 1_000_003 + 7;
                uint256 share = referralVault.quoteReferralShare(fee);
                quotes[q].mint(address(this), share);
                quotes[q].approve(address(referralVault), share);
                address who = round == 1 ? bob : trader;
                uint256 accrued = referralVault.accrueFee(who, address(quotes[q]), fee);
                assertEq(accrued, share);
                expected[q] += share;
                assertEq(referralVault.claimable(referrer, address(quotes[q])), expected[q]);
                assertEq(referralVault.totalClaimable(address(quotes[q])), expected[q]);
            }

            uint256 nativeShare = (round + 1) * 0.01 ether + 3;
            referralVault.accrueNativeFee{value: nativeShare}(trader);
        }

        uint256 nativeExpected = referralVault.claimableNative(referrer);
        assertEq(referralVault.totalEarned(referrer, address(0)), nativeExpected);

        uint256 claimedSum;
        for (uint256 q = 0; q < 2; q++) {
            vm.prank(referrer);
            uint256 got = referralVault.claim(address(quotes[q]));
            assertEq(got, expected[q]);
            assertEq(quotes[q].balanceOf(referrer), expected[q]);
            claimedSum += got;
            assertEq(referralVault.totalClaimed(referrer, address(quotes[q])), expected[q]);
            assertEq(referralVault.totalClaimable(address(quotes[q])), 0);

            vm.prank(referrer);
            vm.expectRevert(IReferralVault.NothingToClaim.selector);
            referralVault.claim(address(quotes[q]));
        }
        assertGt(claimedSum, 0);

        vm.prank(referrer);
        assertEq(referralVault.claimNative(), nativeExpected);
        assertEq(referrer.balance, nativeExpected);
        vm.prank(referrer);
        vm.expectRevert(IReferralVault.NothingToClaim.selector);
        referralVault.claimNative();

        // Accrue again after claiming: balances restart from zero and add cleanly.
        uint256 share2 = referralVault.quoteReferralShare(5_000_000);
        usdc6.mint(address(this), share2);
        usdc6.approve(address(referralVault), share2);
        referralVault.accrueFee(trader, address(usdc6), 5_000_000);
        vm.prank(referrer);
        assertEq(referralVault.claim(address(usdc6)), share2);
        assertEq(referralVault.totalClaimed(referrer, address(usdc6)), expected[0] + share2);
        assertEq(referralVault.totalEarned(referrer, address(usdc6)), expected[0] + share2);
        assertEq(usdc6.balanceOf(address(referralVault)), 0);

        // A non-referrer cannot claim someone else's rewards.
        vm.prank(stranger);
        vm.expectRevert(IReferralVault.NothingToClaim.selector);
        referralVault.claimNative();
    }

    function test_Referral_DustShareRoundsToZeroWithoutPull() public {
        vm.prank(trader);
        referralVault.bindReferrer(referrer);
        // 4 * 2000 / 10000 = 0
        usdc6.mint(address(this), 4);
        usdc6.approve(address(referralVault), 4);
        assertEq(referralVault.accrueFee(trader, address(usdc6), 4), 0);
        assertEq(usdc6.balanceOf(address(referralVault)), 0);
        // 5 * 2000 / 10000 = 1
        usdc6.mint(address(this), 1);
        usdc6.approve(address(referralVault), 1);
        assertEq(referralVault.accrueFee(trader, address(usdc6), 5), 1);
        assertEq(referralVault.claimable(referrer, address(usdc6)), 1);
    }

    function test_Referral_UnauthorizedAdminCalls() public {
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        referralVault.setReferralBps(100);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        referralVault.setAuthorizedRouter(stranger, true);
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(IReferralVault.ReferralBpsExceedsMax.selector, 2_501, 2_500));
        referralVault.setReferralBps(2_501);
    }
}
