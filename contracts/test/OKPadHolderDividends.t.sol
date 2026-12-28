// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {MockV3Factory, MockWOKB} from "./helpers/OKPadMocks.sol";

contract DividendMockLaunchFactory {
    address public immutable wokb;
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function registerToken(address token, address feeRecipient, address quote) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = feeRecipient;
        quoteOf[token] = quote;
    }
}


contract MockERC20 is ERC20 {
    uint8 private _dec;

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

contract ReentrantClaimer {
    HolderDividendPool public pool;
    uint256 public reenterAttempts;
    bool public reenterSucceeded;

    constructor(HolderDividendPool pool_) {
        pool = pool_;
    }

    function approveAndStake(MockERC20 token, uint256 amount) external {
        token.approve(address(pool), amount);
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
        }
    }
}

contract OKPadHolderDividendsTest is Test {
    address internal owner = address(this);
    address internal treasury = address(0xFEE1);
    address internal locker = address(0x10C4);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCA201);
    address internal attacker = address(0xBAD);

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    DividendMockLaunchFactory internal launchFactory;
    FeeRouter internal feeRouter;
    HolderDividendFactory internal dividendFactory;

    MockERC20 internal launchToken;
    MockERC20 internal quoteToken;
    MockERC20 internal junkToken;
    HolderDividendPool internal pool;

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        launchFactory = new DividendMockLaunchFactory(address(wokb));
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(0x5A02), address(v3Factory));
        feeRouter.setWiring(address(launchFactory), locker);

        dividendFactory = new HolderDividendFactory(address(feeRouter), address(launchFactory));

        launchToken = new MockERC20("OKPad Dividend Token", "OKDIV", 18);
        quoteToken = new MockERC20("USD Coin", "USDC", 6);
        junkToken = new MockERC20("Junk Token", "JUNK", 18);

        address predicted = dividendFactory.predictPool(address(launchToken));
        launchFactory.registerToken(address(launchToken), predicted, address(quoteToken));
        pool = HolderDividendPool(payable(dividendFactory.deployPool(address(launchToken))));

        launchToken.mint(alice, 500_000 ether);
        launchToken.mint(bob, 300_000 ether);
        launchToken.mint(carol, 200_000 ether);
        launchToken.mint(attacker, 5_000_000 ether);

        vm.deal(locker, 1_000 ether);
        quoteToken.mint(locker, 1_000_000e6);
        vm.prank(locker);
        quoteToken.approve(address(feeRouter), type(uint256).max);
    }

    function _stake(address user, uint256 amount) internal {
        vm.startPrank(user);
        launchToken.approve(address(pool), amount);
        pool.stake(amount);
        vm.stopPrank();
    }

    function _routeNativeFee(uint256 totalFee) internal returns (uint256 creatorShare) {
        (creatorShare,,) = feeRouter.previewSplit(totalFee);
        vm.prank(locker);
        feeRouter.routeFee{value: totalFee}(address(launchToken), address(pool));
    }

    function _routeQuoteFee(uint256 totalFee) internal returns (uint256 creatorShare) {
        (creatorShare,,) = feeRouter.previewSplit(totalFee);
        vm.prank(locker);
        feeRouter.routeFeeToken(address(launchToken), address(pool), address(quoteToken), totalFee);
    }

    function test_PredictPoolMatchesDeployedAndEnsureIdempotent() public {
        MockERC20 secondToken = new MockERC20("Second", "SEC", 18);
        address predicted = dividendFactory.predictPool(address(secondToken));

        address deployed = dividendFactory.deployPool(address(secondToken));
        assertEq(deployed, predicted);
        assertEq(dividendFactory.poolOf(address(secondToken)), deployed);
        assertEq(dividendFactory.poolCount(), 2);
        assertEq(dividendFactory.poolAt(1), deployed);

        // ensurePool is idempotent
        assertEq(dividendFactory.ensurePool(address(secondToken)), deployed);

        // duplicate deploy reverts
        vm.expectRevert(HolderDividendFactory.PoolAlreadyDeployed.selector);
        dividendFactory.deployPool(address(secondToken));

        // zero address reverts
        vm.expectRevert(HolderDividendFactory.ZeroAddress.selector);
        dividendFactory.predictPool(address(0));
        vm.expectRevert(HolderDividendFactory.ZeroAddress.selector);
        dividendFactory.deployPool(address(0));
    }

    function test_ImplementationCannotBeInitialized() public {
        HolderDividendPool impl = HolderDividendPool(payable(dividendFactory.poolImplementation()));
        vm.expectRevert(HolderDividendPool.AlreadyInitialized.selector);
        impl.initialize(address(launchToken), address(feeRouter), address(launchFactory));
    }

    function test_NativeOkbProportionalSplitToTheWei() public {
        _stake(alice, 500_000 ether); // 50%
        _stake(bob, 300_000 ether); // 30%
        _stake(carol, 200_000 ether); // 20%

        uint256 creatorShare = _routeNativeFee(10 ether); // 7 ether to holders
        assertEq(creatorShare, 7 ether);

        // previewPendingRewards reflects un-synced FeeRouter balance
        assertEq(pool.previewPendingRewards(alice, address(0)), 3.5 ether);
        assertEq(pool.previewPendingRewards(bob, address(0)), 2.1 ether);
        assertEq(pool.previewPendingRewards(carol, address(0)), 1.4 ether);

        uint256 distributed = pool.syncRewards();
        assertEq(distributed, 7 ether);
        assertEq(pool.pendingRewards(alice), 3.5 ether);
        assertEq(pool.pendingRewards(bob), 2.1 ether);
        assertEq(pool.pendingRewards(carol), 1.4 ether);

        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        uint256 paidAlice = pool.claim();
        assertEq(paidAlice, 3.5 ether);
        assertEq(alice.balance - aliceBefore, 3.5 ether);
        assertEq(pool.pendingRewards(alice), 0);

        vm.prank(bob);
        assertEq(pool.claim(), 2.1 ether);
        vm.prank(carol);
        assertEq(pool.claim(), 1.4 ether);

        (, uint256 undist, uint256 rec, uint256 claimed, uint256 accBal) = pool.assetState(address(0));
        assertEq(rec, 7 ether);
        assertEq(claimed, 7 ether);
        assertEq(undist, 0);
        assertEq(accBal, 0);
    }

    function test_TotalStakedZeroQueuesAndDistributesLater() public {
        uint256 creatorShare = _routeNativeFee(2 ether); // 1.4 ether
        uint256 dist0 = pool.syncRewards();
        assertEq(dist0, 0);

        (uint256 acc0, uint256 undist0, uint256 rec0,,) = pool.assetState(address(0));
        assertEq(acc0, 0);
        assertEq(undist0, creatorShare);
        assertEq(rec0, creatorShare);

        // Alice stakes first while rewards are queued; when Bob arrives, auto-sync credits queued rewards to Alice
        _stake(alice, 300_000 ether);
        _stake(bob, 100_000 ether);
        assertApproxEqAbs(pool.pendingRewards(alice), creatorShare, 1);
        assertEq(pool.pendingRewards(bob), 0);

        // Subsequent fees split 75% Alice / 25% Bob
        _routeNativeFee(2 ether); // another 1.4 ether -> 1.05 Alice, 0.35 Bob
        pool.syncRewards();
        assertApproxEqAbs(pool.pendingRewards(alice), 2.45 ether, 1);
        assertEq(pool.pendingRewards(bob), 0.35 ether);

        vm.prank(alice);
        assertApproxEqAbs(pool.claim(), 2.45 ether, 1);
        vm.prank(bob);
        assertEq(pool.claim(), 0.35 ether);
    }

    function test_MultiAssetNativeAndErc20QuoteRewards() public {
        _stake(alice, 400_000 ether); // 80%
        _stake(bob, 100_000 ether); // 20%

        uint256 okbShare = _routeNativeFee(5 ether); // 3.5 OKB
        uint256 usdcShare = _routeQuoteFee(10_000e6); // 7,000 USDC

        assertEq(okbShare, 3.5 ether);
        assertEq(usdcShare, 7_000e6);

        // Junk token is rejected (anti-DoS)
        vm.expectRevert(HolderDividendPool.UnsupportedRewardAsset.selector);
        pool.syncRewardsToken(address(junkToken));

        // Claim both assets in one tx via claimAll()
        uint256 aliceOkbBefore = alice.balance;
        vm.prank(alice);
        uint256 countAlice = pool.claimAll();
        assertEq(countAlice, 2);
        assertEq(alice.balance - aliceOkbBefore, 2.8 ether);
        assertEq(quoteToken.balanceOf(alice), 5_600e6);

        uint256 bobOkbBefore = bob.balance;
        vm.prank(bob);
        uint256 countBob = pool.claimAll();
        assertEq(countBob, 2);
        assertEq(bob.balance - bobOkbBefore, 0.7 ether);
        assertEq(quoteToken.balanceOf(bob), 1_400e6);

        // Second claimAll reverts NothingToClaim
        vm.prank(alice);
        vm.expectRevert(HolderDividendPool.NothingToClaim.selector);
        pool.claimAll();
    }

    function test_UnstakeAndRestakePreservesAccruedRewards() public {
        _stake(alice, 200_000 ether);
        _stake(bob, 200_000 ether);

        _routeNativeFee(4 ether); // 2.8 OKB -> 1.4 each

        // Next block: Alice unstakes half without claiming yet
        vm.roll(block.number + 1);
        vm.prank(alice);
        pool.unstake(100_000 ether);
        assertEq(pool.pendingRewards(alice), 1.4 ether);
        assertEq(pool.pendingRewards(bob), 1.4 ether);

        // Now Alice has 100k (1/3) and Bob has 200k (2/3)
        _routeNativeFee(3 ether); // 2.1 OKB -> 0.7 Alice, 1.4 Bob
        pool.syncRewards();

        assertApproxEqAbs(pool.pendingRewards(alice), 2.1 ether, 1);
        assertApproxEqAbs(pool.pendingRewards(bob), 2.8 ether, 1);

        // Alice unstakes remaining half, rewards still intact
        vm.roll(block.number + 1);
        vm.prank(alice);
        pool.unstake(100_000 ether);
        assertEq(pool.stakedBalance(alice), 0);

        vm.prank(alice);
        uint256 claimed = pool.claim();
        assertApproxEqAbs(claimed, 2.1 ether, 1);
    }

    function test_FlashLoanSameBlockUnstakeBlocked() public {
        _stake(attacker, 1_000_000 ether);

        // Same block unstake MUST revert
        vm.prank(attacker);
        vm.expectRevert(HolderDividendPool.SameBlockUnstake.selector);
        pool.unstake(1_000_000 ether);

        // Next block succeeds
        vm.roll(block.number + 1);
        vm.prank(attacker);
        pool.unstake(1_000_000 ether);
        assertEq(pool.stakedBalance(attacker), 0);
    }

    function test_SandwichStakeCannotCapturePreExistingFees() public {
        // Alice is the sole staker when fees accrue in FeeRouter (not yet synced)
        _stake(alice, 100_000 ether);
        _routeNativeFee(10 ether); // 7 ether pending in FeeRouter

        // Attacker sees pending fees in FeeRouter and stakes 50x Alice's balance BEFORE syncRewards()
        _stake(attacker, 5_000_000 ether);

        // Because stake() auto-synced first, Alice got 100% of the 7 OKB and Attacker got 0!
        assertEq(pool.pendingRewards(alice), 7 ether);
        assertEq(pool.pendingRewards(attacker), 0);
    }

    function test_ReentrancyOnNativeClaimBlocked() public {
        ReentrantClaimer evil = new ReentrantClaimer(pool);
        launchToken.mint(address(evil), 100_000 ether);
        evil.approveAndStake(launchToken, 100_000 ether);
        _stake(alice, 100_000 ether);

        _routeNativeFee(10 ether); // 7 ether -> 3.5 each

        uint256 paid = evil.triggerClaim();
        assertEq(paid, 3.5 ether);
        assertEq(address(evil).balance, 3.5 ether);
        assertEq(evil.reenterAttempts(), 1);
        assertFalse(evil.reenterSucceeded());

        // Alice's share is completely untouched
        vm.prank(alice);
        assertEq(pool.claim(), 3.5 ether);
    }

    function test_DustRemainderRollsOverNeverLost() public {
        _stake(alice, 1 ether);
        _stake(bob, 1 ether);
        _stake(carol, 1 ether);

        // Send 100 wei directly (100 % 3 = 1 wei remainder)
        vm.deal(address(this), 1 ether);
        (bool ok1,) = address(pool).call{value: 100}("");
        assertTrue(ok1);
        pool.syncRewards();

        (, uint256 undist1, uint256 rec1,,) = pool.assetState(address(0));
        assertEq(pool.pendingRewards(alice), 33);
        assertEq(pool.pendingRewards(bob), 33);
        assertEq(pool.pendingRewards(carol), 33);
        assertLe(99 + undist1, rec1);

        // Send 3 more wei -> each staker advances cleanly to 34 wei with vault strictly solvent
        (bool ok2,) = address(pool).call{value: 3}("");
        assertTrue(ok2);
        pool.syncRewards();

        (, uint256 undist2, uint256 rec2,,) = pool.assetState(address(0));
        assertEq(pool.pendingRewards(alice), 34);
        assertEq(pool.pendingRewards(bob), 34);
        assertEq(pool.pendingRewards(carol), 34);
        assertLe(102 + undist2, rec2);
    }
}
