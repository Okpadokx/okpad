// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {IHolderDividendFactory} from "../src/interfaces/IHolderDividendFactory.sol";

// ═══════════════════════════════════════════════════════════════════════════
// Test Mocks (LaunchpadToken, FeeRouter, LpLocker, ERC-20 Quotes, Adversaries)
// ═══════════════════════════════════════════════════════════════════════════

contract MockHookedLaunchToken is ERC20 {
    uint256 public constant MAX_SUPPLY = 1_000_000_000 ether; // 1e27
    address public dividendPool;

    constructor(address initialHolder) ERC20("MockLaunch", "MLT") {
        _mint(initialHolder, MAX_SUPPLY);
    }

    function setDividendPool(address pool_) external {
        dividendPool = pool_;
    }

    function forceCallHook(address from, address to, uint256 value) external {
        IHolderDividendPool(dividendPool).onTokenTransfer(from, to, value);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (dividendPool != address(0)) {
            IHolderDividendPool(dividendPool).onTokenTransfer(from, to, value);
        }
    }
}

contract MockQuoteERC20 is ERC20 {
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

/// @notice ERC-20 with configurable blacklist (reverts or returns false), USDT 0-return, and return-bomb.
contract MockAdversarialERC20 is ERC20 {
    mapping(address => bool) public revertOnTransfer;
    mapping(address => bool) public returnFalseOnTransfer;
    bool public returnBombEnabled;
    bool public usdtNoReturnMode;

    constructor() ERC20("AdvQuote", "ADV") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setRevertOnTransfer(address user, bool v) external {
        revertOnTransfer[user] = v;
    }

    function setReturnFalseOnTransfer(address user, bool v) external {
        returnFalseOnTransfer[user] = v;
    }

    function setReturnBomb(bool v) external {
        returnBombEnabled = v;
    }

    function setUsdtNoReturn(bool v) external {
        usdtNoReturnMode = v;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (revertOnTransfer[to]) revert("BLACKLISTED");
        if (returnFalseOnTransfer[to]) return false;
        _transfer(msg.sender, to, amount);

        if (usdtNoReturnMode) {
            assembly {
                return(0, 0)
            }
        }
        if (returnBombEnabled) {
            assembly {
                mstore(0x00, 1)
                return(0x00, 0x10000)
            }
        }
        return true;
    }
}

contract MockFeeRouter {
    mapping(address => uint256) public creatorFees;
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;

    function creditNative(address recipient) external payable {
        creatorFees[recipient] += msg.value;
    }

    function creditQuote(address recipient, address quote, uint256 amount) external {
        IERC20(quote).transferFrom(msg.sender, address(this), amount);
        creatorFeesQuote[recipient][quote] += amount;
    }

    function claimCreatorFees() external {
        uint256 amt = creatorFees[msg.sender];
        require(amt > 0, "NothingToClaim");
        creatorFees[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amt}("");
        require(ok, "ClaimFailed");
    }

    function claimCreatorFeesQuote(address quote) external {
        uint256 amt = creatorFeesQuote[msg.sender][quote];
        require(amt > 0, "NothingToClaim");
        creatorFeesQuote[msg.sender][quote] = 0;
        require(IERC20(quote).transfer(msg.sender, amt), "QuoteTransferFailed");
    }

    receive() external payable {}
}

contract MockLpLocker {
    error NothingToCollect();
    error UnexpectedLockerError();

    MockFeeRouter public immutable feeRouter;
    uint256 public pendingNativeForNextCollect;
    address public pendingRecipient;
    uint256 public collectCalls;
    bool public simulateUnexpectedError;
    uint256 public burnExtraGas;

    constructor(MockFeeRouter feeRouter_) {
        feeRouter = feeRouter_;
    }

    function setSimulateUnexpectedError(bool v) external {
        simulateUnexpectedError = v;
    }

    function setBurnExtraGas(uint256 gasToBurn) external {
        burnExtraGas = gasToBurn;
    }

    function queueNativeFee(address recipient) external payable {
        pendingRecipient = recipient;
        pendingNativeForNextCollect += msg.value;
    }

    function collectFeesForToken(address) external returns (uint256 routedOkb) {
        ++collectCalls;
        if (simulateUnexpectedError) revert UnexpectedLockerError();
        if (burnExtraGas > 0) {
            uint256 startGas = gasleft();
            uint256 x;
            while (startGas - gasleft() < burnExtraGas) {
                x = uint256(keccak256(abi.encode(x)));
            }
        }
        routedOkb = pendingNativeForNextCollect;
        if (routedOkb == 0) revert NothingToCollect();
        pendingNativeForNextCollect = 0;
        feeRouter.creditNative{value: routedOkb}(pendingRecipient);
    }
}

contract GasGriefRecipient {
    receive() external payable {
        while (true) {}
    }
}

contract ReturnBombRecipient {
    receive() external payable {
        assembly {
            revert(0, 0x19000)
        }
    }
}

contract SucceedingReturnBombRecipient {
    receive() external payable {
        assembly {
            return(0, 0x19000)
        }
    }
}

contract RevertingRecipient {
    bool public acceptEth;

    function setAcceptEth(bool v) external {
        acceptEth = v;
    }

    function pull(HolderDividendPool pool) external returns (uint256) {
        return pool.claim();
    }

    receive() external payable {
        if (!acceptEth) revert("NO_ETH");
    }
}

contract ReentrantRecipient {
    HolderDividendPool public pool;
    MockHookedLaunchToken public token;
    address public transferTarget;
    uint8 public mode; // 1 = reenter claim, 2 = reenter syncRewards, 3 = transfer tokens during receive
    bool public reenterSucceeded;

    function configure(HolderDividendPool pool_, MockHookedLaunchToken token_, address target_, uint8 mode_) external {
        pool = pool_;
        token = token_;
        transferTarget = target_;
        mode = mode_;
        reenterSucceeded = false;
    }

    function doClaim() external returns (uint256) {
        return pool.claim();
    }

    receive() external payable {
        if (mode == 1) {
            try pool.claim() {
                reenterSucceeded = true;
            } catch {}
        } else if (mode == 2) {
            try pool.syncRewards() {
                reenterSucceeded = true;
            } catch {}
        } else if (mode == 3) {
            uint256 bal = token.balanceOf(address(this));
            if (bal > 0) {
                token.transfer(transferTarget, bal / 2);
            }
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Main Unit, Fuzz, Adversarial, Regression & Gas Benchmark Suite
// ═══════════════════════════════════════════════════════════════════════════

contract MockLaunchFactoryWithPresets {
    uint256 public nativePreset0 = 32 ether;
    mapping(address => uint256) public quotePreset0;

    function setQuotePreset0(address quote, uint256 p0) external {
        quotePreset0[quote] = p0;
    }

    function startingMcForPreset(uint8) external view returns (uint256) {
        return nativePreset0;
    }

    function startingMcForQuotePreset(address quote, uint8) external view returns (uint256) {
        return quotePreset0[quote];
    }
}

contract OKPadHolderDividendsTest is Test {
    uint256 internal constant MIN_ROUND = 300;

    address internal owner = makeAddr("owner");
    address internal launchFactory = makeAddr("launchFactory");
    address internal swapRouter = makeAddr("swapRouter");
    address internal positionManager = makeAddr("positionManager");
    address internal v3Factory = makeAddr("v3Factory");
    address internal wokb = makeAddr("wokb");
    address internal taxRouter = makeAddr("taxRouter");
    address internal v3Pool = makeAddr("v3Pool");

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal keeper = makeAddr("keeper");

    MockFeeRouter internal feeRouter;
    MockLpLocker internal lpLocker;
    HolderDividendFactory internal divFactory;
    MockHookedLaunchToken internal token;
    HolderDividendPool internal pool;

    function setUp() public {
        vm.warp(1_700_000_000);
        feeRouter = new MockFeeRouter();
        lpLocker = new MockLpLocker(feeRouter);

        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            launchFactory,
            address(lpLocker),
            swapRouter,
            positionManager,
            v3Factory,
            wokb
        );
        vm.prank(owner);
        divFactory.setTaxRouter(taxRouter);

        token = new MockHookedLaunchToken(v3Pool);

        vm.prank(launchFactory);
        address deployed = divFactory.deployPoolForLaunch(address(token), v3Pool, wokb);
        pool = HolderDividendPool(payable(deployed));
        token.setDividendPool(address(pool));

        vm.deal(address(this), 1_000_000 ether);
        vm.deal(keeper, 100 ether);
    }

    function _buy(address user, uint256 amount) internal {
        vm.prank(v3Pool);
        token.transfer(user, amount);
    }

    function _sell(address user, uint256 amount) internal {
        vm.prank(user);
        token.transfer(v3Pool, amount);
    }

    function _sendNativeFeesAndSync(uint256 amount) internal returns (uint256) {
        feeRouter.creditNative{value: amount}(address(pool));
        vm.prank(keeper);
        return pool.syncRewards();
    }

    // ── 1. Factory, Deployment & Clone Security ─────────────────────────

    function test_Factory_PredictAndDeploy_OnlyLaunchFactory() public {
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        address predicted = divFactory.predictPool(address(t2));

        vm.prank(alice);
        vm.expectRevert(IHolderDividendFactory.OnlyLaunchFactory.selector);
        divFactory.deployPoolForLaunch(address(t2), v3Pool, wokb);

        vm.prank(launchFactory);
        address deployed = divFactory.deployPoolForLaunch(address(t2), v3Pool, wokb);
        assertEq(deployed, predicted);
        assertEq(divFactory.poolOf(address(t2)), deployed);
        assertEq(divFactory.poolCount(), 2);
        assertEq(divFactory.poolAt(1), deployed);

        vm.prank(launchFactory);
        vm.expectRevert(IHolderDividendFactory.PoolAlreadyDeployed.selector);
        divFactory.deployPoolForLaunch(address(t2), v3Pool, wokb);
    }

    function test_ImplementationLocked_CannotInitialize() public {
        address impl = divFactory.poolImplementation();
        address[] memory ex = new address[](0);
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        HolderDividendPool(payable(impl)).initialize(address(token), address(0), v3Pool, address(feeRouter), launchFactory, ex);
    }

    function test_Factory_SetTaxRouter_OnlyOwner_Once() public {
        HolderDividendFactory f2 = new HolderDividendFactory(
            owner, address(feeRouter), launchFactory, address(lpLocker), swapRouter, positionManager, v3Factory, wokb
        );
        vm.prank(alice);
        vm.expectRevert();
        f2.setTaxRouter(taxRouter);

        // LOW-2: deploying a pool before setTaxRouter reverts TaxRouterNotSet
        vm.prank(launchFactory);
        vm.expectRevert(HolderDividendFactory.TaxRouterNotSet.selector);
        f2.deployPoolForLaunch(address(token), v3Pool, wokb);

        vm.prank(owner);
        f2.setTaxRouter(taxRouter);
        assertEq(f2.taxRouter(), taxRouter);

        vm.prank(owner);
        vm.expectRevert(IHolderDividendFactory.TaxRouterAlreadySet.selector);
        f2.setTaxRouter(makeAddr("taxRouter2"));
    }

    // ── 2. Exclusions & EIP-7702 / Smart Wallet Eligibility ─────────────

    function test_CoreExclusions_And_OtherContractsEarn() public {
        assertTrue(pool.isExcluded(address(0)));
        assertTrue(pool.isExcluded(address(1)));
        assertTrue(pool.isExcluded(pool.DEAD_ADDRESS()));
        assertTrue(pool.isExcluded(address(pool)));
        assertTrue(pool.isExcluded(address(divFactory)));
        assertTrue(pool.isExcluded(v3Pool));
        assertTrue(pool.isExcluded(launchFactory));
        assertTrue(pool.isExcluded(address(feeRouter)));
        assertTrue(pool.isExcluded(address(lpLocker)));
        assertTrue(pool.isExcluded(swapRouter));
        assertTrue(pool.isExcluded(positionManager));
        assertTrue(pool.isExcluded(taxRouter));

        // Legacy exclusion mutators revert so core exclusions are permanent and EOAs/7702 can never be excluded
        vm.prank(owner);
        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.setExcludedContract(v3Pool, false);

        vm.prank(owner);
        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.excludeV3Pool(makeAddr("secondaryPool"));

        // EIP-7702 delegated EOA (23-byte code starting with 0xef0100) counts as a normal holder
        address eip7702User = makeAddr("eip7702User");
        vm.etch(eip7702User, abi.encodePacked(bytes3(0xef0100), address(0x1234567890123456789012345678901234567890)));
        assertFalse(pool.isExcluded(eip7702User));

        address smartWallet = makeAddr("smartWallet");
        vm.etch(smartWallet, hex"60006000fd");
        assertFalse(pool.isExcluded(smartWallet));

        _buy(eip7702User, 100 ether);
        _buy(smartWallet, 100 ether);

        skip(MIN_ROUND);
        _sendNativeFeesAndSync(2 ether);

        assertApproxEqAbs(pool.pendingRewards(eip7702User), 1 ether, 1);
        assertApproxEqAbs(pool.pendingRewards(smartWallet), 1 ether, 1);
        assertLe(pool.pendingRewards(eip7702User) + pool.pendingRewards(smartWallet), 2 ether);
    }

    function test_NoMinimumBalance_OneWeiEarns() public {
        _buy(alice, 1);
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(1 ether);
        assertApproxEqAbs(pool.pendingRewards(alice), 1 ether, 1);
        assertLe(pool.pendingRewards(alice), 1 ether);
    }

    // ── 3. Time-Weighted Rounds, Partial Sells & Full-Exit Forfeiture ───

    function test_TimeWeightedRounds_ProRata_And_Views() public {
        assertEq(pool.MIN_ROUND_DURATION(), MIN_ROUND);
        assertEq(pool.STREAM_DURATION(), MIN_ROUND);

        uint64 startTs = uint64(block.timestamp);
        _buy(alice, 100 ether);
        skip(300);
        _buy(bob, 100 ether);
        skip(300);
        // Alice weight = 100 * 600 = 60,000; Bob weight = 100 * 300 = 30,000 -> 2/3 Alice, 1/3 Bob
        _sendNativeFeesAndSync(3 ether);

        assertEq(pool.roundCount(), 1);
        assertApproxEqAbs(pool.pendingRewards(alice), 2 ether, 1);
        assertLe(pool.pendingRewards(alice), 2 ether);
        assertApproxEqAbs(pool.pendingRewards(bob), 1 ether, 1);
        assertLe(pool.pendingRewards(alice) + pool.pendingRewards(bob), 3 ether);

        (uint256 rpw, uint256 accAtEnd, uint64 rStart, uint64 rEnd, uint256 totW, uint256 dist) = pool.roundInfo(1);
        assertGt(rpw, 0);
        assertGt(accAtEnd, 0);
        assertEq(rStart, startTs);
        assertEq(rEnd, startTs + 600);
        assertEq(totW, 90_000 ether);
        assertEq(dist, 3 ether);

        (uint256 curId, , , , , uint256 lastAmt, uint64 lastClosed) = pool.currentRoundInfo();
        assertEq(curId, 2);
        assertEq(lastAmt, 3 ether);
        assertEq(lastClosed, startTs + 600);

        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        pool.claim();
        assertApproxEqAbs(alice.balance - aliceBefore, 2 ether, 1);
        assertEq(pool.pendingRewards(alice), 0);
    }

    function test_PartialSell_KeepsWeight() public {
        _buy(alice, 100 ether);
        _buy(bob, 100 ether);

        skip(200);
        _sell(alice, 50 ether);

        skip(200);
        // Alice weight = 100*200 + 50*200 = 30,000; Bob = 100*400 = 40,000 -> 3/7 Alice, 4/7 Bob
        _sendNativeFeesAndSync(7 ether);

        assertApproxEqAbs(pool.pendingRewards(alice), 3 ether, 1);
        assertApproxEqAbs(pool.pendingRewards(bob), 4 ether, 1);
        assertLe(pool.pendingRewards(alice) + pool.pendingRewards(bob), 7 ether);
    }

    function test_FullExit_ForfeitsRoundWeight_ToOtherHolders() public {
        _buy(alice, 100 ether);
        _buy(bob, 100 ether);

        skip(200);
        _sell(alice, 100 ether);

        (uint256 aliceW, uint256 totalW) = pool.roundWeight(alice);
        (uint256 bobW,) = pool.roundWeight(bob);
        assertEq(aliceW, 0);
        assertEq(bobW, totalW);

        skip(100);
        _sendNativeFeesAndSync(10 ether);

        assertEq(pool.pendingRewards(alice), 0);
        assertApproxEqAbs(pool.pendingRewards(bob), 10 ether, 1);
        assertLe(pool.pendingRewards(bob), 10 ether);
    }

    function test_FullExit_ThenRebuy_StartsFreshWeight() public {
        _buy(alice, 100 ether);
        _buy(bob, 100 ether);

        skip(200);
        _sell(alice, 100 ether);

        skip(100);
        _buy(alice, 100 ether);

        skip(100);
        // Alice weight = 100 * 100 = 10,000; Bob = 100 * 400 = 40,000 -> 1/5 Alice, 4/5 Bob
        _sendNativeFeesAndSync(5 ether);

        assertApproxEqAbs(pool.pendingRewards(alice), 1 ether, 1);
        assertApproxEqAbs(pool.pendingRewards(bob), 4 ether, 1);
    }

    function test_PassiveHolder_O1Settlement_Across100Rounds() public {
        _buy(alice, 100 ether);
        _buy(bob, 100 ether);

        for (uint256 i = 0; i < 100; ++i) {
            skip(MIN_ROUND);
            _sendNativeFeesAndSync(1 ether);
            if (i % 10 == 0) {
                vm.prank(bob);
                token.transfer(carol, 1 ether);
                vm.prank(carol);
                token.transfer(bob, 1 ether);
            }
        }

        assertEq(pool.roundCount(), 100);
        assertApproxEqAbs(pool.pendingRewards(alice), 50 ether, 2);
        assertLe(pool.pendingRewards(alice), 50 ether);

        uint256 g0 = gasleft();
        vm.prank(alice);
        uint256 claimed = pool.claim();
        uint256 gasUsed = g0 - gasleft();
        assertApproxEqAbs(claimed, 50 ether, 2);
        assertLt(gasUsed, 150_000, "O(1) claim across 100 rounds must stay cheap");
    }

    // ── 4. Atomic LP Collection & Anti-OOG-Griefing ─────────────────────

    function test_AtomicLpCollection_And_AntiOogGriefing() public {
        _buy(alice, 100 ether);
        skip(MIN_ROUND);

        lpLocker.queueNativeFee{value: 4 ether}(address(pool));

        // 1. Caller under-supplying gas (< MIN_COLLECT_GAS = 1_500_000) reverts instead of bypassing collection
        vm.prank(keeper);
        vm.expectRevert(HolderDividendPool.InsufficientGasForCollection.selector);
        pool.syncRewards{gas: 1_000_000}();
        assertEq(pool.roundCount(), 0);

        // 2. HIGH-1: Non-NothingToCollect custom error reverts CollectionFailed (cannot close round uncollected)
        lpLocker.setSimulateUnexpectedError(true);
        feeRouter.creditNative{value: 1}(address(pool)); // 1 wei donation attempt
        vm.prank(keeper);
        vm.expectRevert(HolderDividendPool.CollectionFailed.selector);
        pool.syncRewards();
        assertEq(pool.roundCount(), 0);

        // 3. CRIT-1: >700k gas collection (matching real V3 swap on X Layer) succeeds with uncapped forwarding
        lpLocker.setSimulateUnexpectedError(false);
        lpLocker.setBurnExtraGas(750_000);
        vm.prank(keeper);
        uint256 arrived = pool.syncRewards();
        assertEq(arrived, 4 ether + 1);
        assertEq(pool.roundCount(), 1);
        assertApproxEqAbs(pool.pendingRewards(alice), 4 ether + 1, 1);
        assertLe(pool.pendingRewards(alice), 4 ether + 1);
    }

    function test_RewardRemainder_NoStrandingWhenWeightDropsSharply() public {
        // Round 1: massive weight (1e27 * 300 = 3e29) with 1 wei reward -> leaves large remainder
        _buy(alice, 1_000_000_000 ether);
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(1);
        uint256 remAfterR1 = pool.rewardRemainder();
        assertGt(remAfterR1, 0);

        // Almost entire supply exits, leaving 1 wei of supply for Round 2 (weight = 300 << remAfterR1)
        _sell(alice, 1_000_000_000 ether - 1);
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(1);

        // MED-1: Full remainder released in Round 2 (rewardRemainder < 300), strict solvency holds
        assertLt(pool.rewardRemainder(), 300);
        assertLe(pool.pendingRewards(alice), 2);
        assertGe(pool.pendingRewards(alice), 1);
    }

    function test_DirectTransferCaptured_And_ERC20PoolRejectsNative() public {
        _buy(alice, 100 ether);
        skip(MIN_ROUND);

        (bool ok,) = address(pool).call{value: 2 ether}("");
        assertTrue(ok);

        vm.prank(keeper);
        uint256 arrived = pool.syncRewards();
        assertEq(arrived, 2 ether);
        assertApproxEqAbs(pool.pendingRewards(alice), 2 ether, 1);
        assertLe(pool.pendingRewards(alice), 2 ether);

        MockQuoteERC20 usdc = new MockQuoteERC20("USDC", "USDC", 6);
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(usdc))));

        (bool ok2,) = address(p2).call{value: 1 ether}("");
        assertFalse(ok2);
    }

    // ── 5. Anti-Sniping & Zero-Holder Regressions ───────────────────────

    function test_AntiSniping_MinRoundLength_And_LateBuyer() public {
        _buy(alice, 100 ether);
        feeRouter.creditNative{value: 10 ether}(address(pool));

        // 299s < 300s -> pulls fees into undistributed but does NOT close round
        skip(299);
        vm.prank(keeper);
        pool.syncRewards();
        assertEq(pool.roundCount(), 0);
        assertEq(pool.undistributed(), 10 ether);
        assertEq(pool.pendingRewards(alice), 0);

        // Sniper buys 100 ether at t = 299 (1s before close) -> gets only 1/301 (< 0.34% << 2% swap fee!)
        _buy(bob, 100 ether);
        skip(1);
        vm.prank(keeper);
        pool.syncRewards();

        assertEq(pool.roundCount(), 1);
        assertApproxEqAbs(pool.pendingRewards(alice), (uint256(10 ether) * 300) / 301, 1);
        assertApproxEqAbs(pool.pendingRewards(bob), (uint256(10 ether) * 1) / 301, 1);
        assertLe(pool.pendingRewards(alice) + pool.pendingRewards(bob), 10 ether);
    }

    function test_ZeroHolder_CarriesFees_And_ResetsClockOnFirstBuyer() public {
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(5 ether);
        assertEq(pool.roundCount(), 0);
        assertEq(pool.undistributed(), 5 ether);

        skip(1000);
        _buy(alice, 100 ether);

        // 1s later cannot close!
        skip(1);
        vm.prank(keeper);
        pool.syncRewards();
        assertEq(pool.roundCount(), 0);

        // Full 300s later closes cleanly
        skip(299);
        vm.prank(keeper);
        pool.syncRewards();
        assertEq(pool.roundCount(), 1);
        assertApproxEqAbs(pool.pendingRewards(alice), 5 ether, 1);
        assertLe(pool.pendingRewards(alice), 5 ether);
    }

    function test_ZeroFeesSync_DoesNotDiscardHolderWeight() public {
        _buy(alice, 100 ether);
        skip(600);
        vm.prank(keeper);
        pool.syncRewards();
        assertEq(pool.roundCount(), 0);
        (uint256 aliceW,) = pool.roundWeight(alice);
        assertEq(aliceW, 100 ether * 600);
    }

    // ── 6. onTokenTransfer Never Reverts ────────────────────────────────

    function test_OnTokenTransfer_NeverReverts_EdgeCases() public {
        vm.expectRevert(IHolderDividendPool.OnlyLaunchToken.selector);
        pool.onTokenTransfer(alice, bob, 1 ether);

        _buy(alice, 10 ether);
        vm.prank(alice);
        token.transfer(alice, 5 ether);
        vm.prank(alice);
        token.transfer(bob, 0);

        token.forceCallHook(alice, bob, 100 ether);
        assertEq(pool.eligibleBalance(alice), 0);
    }

    // ── 7. Batch Push Safety: Gas Grief, Return Bomb, Failing ERC-20 ────

    function test_BatchClaimFor_Native_ResistsGasGriefAndReturnBomb() public {
        GasGriefRecipient griefer = new GasGriefRecipient();
        ReturnBombRecipient bombRevert = new ReturnBombRecipient();
        SucceedingReturnBombRecipient bombOk = new SucceedingReturnBombRecipient();

        _buy(alice, 100 ether);
        _buy(address(griefer), 100 ether);
        _buy(address(bombRevert), 100 ether);
        _buy(address(bombOk), 100 ether);
        _buy(bob, 100 ether);

        skip(MIN_ROUND);
        _sendNativeFeesAndSync(5 ether);

        address[] memory batch = new address[](8);
        batch[0] = address(0);
        batch[1] = v3Pool;
        batch[2] = address(griefer);
        batch[3] = alice;
        batch[4] = address(bombRevert);
        batch[5] = address(bombOk);
        batch[6] = bob;
        batch[7] = alice; // duplicate

        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;
        uint256 bombOkBefore = address(bombOk).balance;

        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(batch);

        assertEq(paidCount, 3);
        assertApproxEqAbs(totalPaid, 3 ether, 3);
        assertApproxEqAbs(alice.balance - aliceBefore, 1 ether, 1);
        assertApproxEqAbs(bob.balance - bobBefore, 1 ether, 1);
        assertApproxEqAbs(address(bombOk).balance - bombOkBefore, 1 ether, 1);

        (uint256 griefAmt, uint64 griefTs) = pool.failedPayoutOf(address(griefer));
        (uint256 bombAmt, uint64 bombTs) = pool.failedPayoutOf(address(bombRevert));
        assertApproxEqAbs(griefAmt, 1 ether, 1);
        assertEq(griefTs, uint64(block.timestamp));
        assertApproxEqAbs(bombAmt, 1 ether, 1);
        assertEq(bombTs, uint64(block.timestamp));
    }

    function test_BatchClaimFor_ERC20_FailingRevertFalseUsdtAndReturnBomb() public {
        MockAdversarialERC20 adv = new MockAdversarialERC20();
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(adv))));
        t2.setDividendPool(address(p2));

        address blacklistedRev = makeAddr("blacklistedRev");
        address blacklistedFalse = makeAddr("blacklistedFalse");
        adv.setRevertOnTransfer(blacklistedRev, true);
        adv.setReturnFalseOnTransfer(blacklistedFalse, true);

        vm.startPrank(v3Pool);
        t2.transfer(alice, 100 ether);
        t2.transfer(blacklistedRev, 100 ether);
        t2.transfer(blacklistedFalse, 100 ether);
        t2.transfer(bob, 100 ether);
        vm.stopPrank();

        skip(MIN_ROUND);
        adv.mint(address(this), 400e6);
        adv.approve(address(feeRouter), 400e6);
        feeRouter.creditQuote(address(p2), address(adv), 400e6);
        p2.syncRewards();

        adv.setReturnBomb(true);

        address[] memory batch = new address[](4);
        batch[0] = blacklistedRev;
        batch[1] = alice;
        batch[2] = blacklistedFalse;
        batch[3] = bob;

        (uint256 paidCount, uint256 totalPaid) = p2.batchClaimFor(batch);
        assertEq(paidCount, 2);
        assertApproxEqAbs(totalPaid, 200e6, 2);
        assertApproxEqAbs(adv.balanceOf(alice), 100e6, 1);
        assertApproxEqAbs(adv.balanceOf(bob), 100e6, 1);

        (uint256 revAmt, uint64 revTs) = p2.failedPayoutOf(blacklistedRev);
        (uint256 flsAmt, uint64 flsTs) = p2.failedPayoutOf(blacklistedFalse);
        assertApproxEqAbs(revAmt, 100e6, 1);
        assertGt(revTs, 0);
        assertApproxEqAbs(flsAmt, 100e6, 1);
        assertGt(flsTs, 0);

        // USDT-style 0-byte return
        adv.setReturnBomb(false);
        adv.setUsdtNoReturn(true);
        skip(MIN_ROUND);
        adv.mint(address(p2), 400e6);
        p2.syncRewards();

        address[] memory batch2 = new address[](1);
        batch2[0] = alice;
        (uint256 paid2, uint256 tot2) = p2.batchClaimFor(batch2);
        assertEq(paid2, 1);
        assertApproxEqAbs(tot2, 100e6, 1);
        assertApproxEqAbs(adv.balanceOf(alice), 200e6, 2);
    }

    // ── 8. Isolated 90-Day Undeliverable Payout Expiry (HIGH-4) ─────────

    function test_UndeliverablePayout_90DayExpiry_IsolatedFromFreshRewards() public {
        RevertingRecipient broken = new RevertingRecipient();
        RevertingRecipient recovers = new RevertingRecipient();

        _buy(address(broken), 100 ether);
        _buy(address(recovers), 100 ether);
        _buy(alice, 100 ether);

        // Day 0: 3 ether round -> 1 ether each. broken & recovers fail push.
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(3 ether);

        address[] memory batch = new address[](3);
        batch[0] = address(broken);
        batch[1] = address(recovers);
        batch[2] = alice;
        pool.batchClaimFor(batch);

        (uint256 failAmt0, uint64 failTs) = pool.failedPayoutOf(address(broken));
        assertApproxEqAbs(failAmt0, 1 ether, 1);
        assertEq(failTs, uint64(block.timestamp));

        // Day 89: Big 30 ether round (10 ether each). Keeper retries batchClaimFor -> still fails.
        vm.warp(uint256(failTs) + 89 days);
        _sendNativeFeesAndSync(30 ether);
        pool.batchClaimFor(batch);

        // failedPayoutOf MUST still be ONLY 1 ether with original Day-0 timestamp (fresh 10 ether NOT aged!)
        (uint256 failAmt89, uint64 failTs89) = pool.failedPayoutOf(address(broken));
        assertEq(failAmt89, failAmt0);
        assertEq(failTs89, failTs);
        assertApproxEqAbs(pool.pendingRewards(address(broken)), 11 ether, 2);

        // Before Day 90, reclaim reverts
        vm.warp(uint256(failTs) + 90 days - 1);
        vm.expectRevert(HolderDividendPool.PayoutNotExpired.selector);
        pool.reclaimExpired(address(broken));

        // Recovering contract pulls full 11 ether before expiry
        recovers.setAcceptEth(true);
        assertApproxEqAbs(recovers.pull(pool), 11 ether, 2);
        (, uint64 recTs) = pool.failedPayoutOf(address(recovers));
        assertEq(recTs, 0);

        // Normal passive holder without failed payout cannot be expired
        vm.expectRevert(HolderDividendPool.PayoutNotExpired.selector);
        pool.reclaimExpired(alice);

        // At Day 90: reclaimExpired returns ONLY the 1 ether from Day 0, leaving the 1-day-old 10 ether intact!
        vm.warp(uint256(failTs) + 90 days);
        address[] memory expBatch = new address[](2);
        expBatch[0] = address(broken);
        expBatch[1] = alice;
        (uint256 recCount, uint256 recTotal) = pool.batchReclaimExpired(expBatch);
        assertEq(recCount, 1);
        assertEq(recTotal, failAmt0);
        assertEq(pool.undistributed(), failAmt0);
        assertApproxEqAbs(pool.pendingRewards(address(broken)), 10 ether, 2);
    }

    // ── 9. Reentrancy Tests ─────────────────────────────────────────────

    function test_Reentrancy_BlockedOnClaimAndSync_TokenTransferAllowed() public {
        ReentrantRecipient att = new ReentrantRecipient();
        _buy(address(att), 100 ether);
        _buy(alice, 100 ether);

        skip(MIN_ROUND);
        _sendNativeFeesAndSync(2 ether);

        att.configure(pool, token, bob, 1);
        att.doClaim();
        assertFalse(att.reenterSucceeded());
        assertApproxEqAbs(address(att).balance, 1 ether, 1);

        skip(MIN_ROUND);
        _sendNativeFeesAndSync(2 ether);
        att.configure(pool, token, bob, 2);
        att.doClaim();
        assertFalse(att.reenterSucceeded());
        assertApproxEqAbs(address(att).balance, 2 ether, 2);

        skip(MIN_ROUND);
        _sendNativeFeesAndSync(2 ether);
        att.configure(pool, token, bob, 3);
        att.doClaim();
        assertApproxEqAbs(address(att).balance, 3 ether, 3);
        assertEq(token.balanceOf(bob), 50 ether);
        assertEq(pool.eligibleBalance(bob), 50 ether);
        assertEq(pool.eligibleBalance(address(att)), 50 ether);
        assertEq(pool.pendingRewards(address(att)), 0);
    }

    // ── 10. Multi-Decimal Fuzz & 1,000+ Syncs Solvency Test ─────────────

    function testFuzz_MultiDecimal_StrictSolvency(
        uint8 decIdx,
        uint256 rewardAmount,
        uint256 balA,
        uint256 balB,
        uint32 dt1,
        uint32 dt2
    ) public {
        uint8[4] memory decs = [uint8(6), uint8(8), uint8(9), uint8(18)];
        uint8 dec = decs[decIdx % 4];

        balA = bound(balA, 1, 500_000_000 ether);
        balB = bound(balB, 1, 500_000_000 ether);
        dt1 = uint32(bound(dt1, 1, 86_400));
        dt2 = uint32(bound(dt2, MIN_ROUND, 86_400));
        rewardAmount = bound(rewardAmount, 1, 1_000_000 * (10 ** dec));

        MockQuoteERC20 q = new MockQuoteERC20("Q", "Q", dec);
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(q))));
        t2.setDividendPool(address(p2));

        vm.prank(v3Pool);
        t2.transfer(alice, balA);
        skip(dt1);
        vm.prank(v3Pool);
        t2.transfer(bob, balB);
        skip(dt2);

        q.mint(address(p2), rewardAmount);
        p2.syncRewards();

        uint256 pa = p2.pendingRewards(alice);
        uint256 pb = p2.pendingRewards(bob);
        assertLe(pa + pb, rewardAmount, "STRICT SOLVENCY VIOLATED");
        assertLe(rewardAmount - (pa + pb), 2, "rounding loss must be <= 2 wei");

        if (pa > 0) {
            vm.prank(alice);
            p2.claim();
        }
        if (pb > 0) {
            vm.prank(bob);
            p2.claim();
        }
        assertGe(q.balanceOf(address(p2)), p2.undistributed());
    }

    function _run1000SyncsForDecimal(uint8 dec) internal {
        MockQuoteERC20 q = new MockQuoteERC20("Q", "Q", dec);
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(q))));
        t2.setDividendPool(address(p2));

        vm.startPrank(v3Pool);
        t2.transfer(alice, 600_000_000 ether);
        t2.transfer(bob, 400_000_000 ether);
        vm.stopPrank();

        uint256 totalSent = 0;
        for (uint256 i = 1; i <= 1000; ++i) {
            skip(MIN_ROUND);
            uint256 amt = (i % 7) + 1;
            q.mint(address(p2), amt);
            p2.syncRewards();
            totalSent += amt;
        }

        uint256 pa = p2.pendingRewards(alice);
        uint256 pb = p2.pendingRewards(bob);
        assertLe(pa + pb, totalSent, "strict solvency across 1000 syncs");
        assertLe(totalSent - (pa + pb), 2, "zero trapped dust across 1000 syncs");

        vm.prank(alice);
        p2.claim();
        vm.prank(bob);
        p2.claim();
    }

    function test_1000Syncs_6Dec_1e27Supply_StrictSolvency() public { _run1000SyncsForDecimal(6); }
    function test_1000Syncs_8Dec_1e27Supply_StrictSolvency() public { _run1000SyncsForDecimal(8); }
    function test_1000Syncs_9Dec_1e27Supply_StrictSolvency() public { _run1000SyncsForDecimal(9); }
    function test_1000Syncs_18Dec_1e27Supply_StrictSolvency() public { _run1000SyncsForDecimal(18); }

    // ── 10b. Second-Audit Regressions (M-1 & M-2) ──────────────────────

    function test_M1_BatchClaimFor_SkipsZeroPayoutUsers_PreservesSubWeiAccrual() public {
        // 8-dec xBTC quote: Alice holds 0.089% of supply, 100 rounds of 1000 satoshis each
        // Each round Alice earns 0.89 satoshis (< 1 wei). Repeated batchClaimFor must NOT destroy her accrual!
        MockQuoteERC20 xbtc = new MockQuoteERC20("xBTC", "xBTC", 8);
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(xbtc))));
        t2.setDividendPool(address(p2));

        vm.startPrank(v3Pool);
        t2.transfer(alice, 890_000 ether);       // 0.089%
        t2.transfer(bob, 999_110_000 ether);     // 99.911%
        vm.stopPrank();

        address[] memory griefBatch = new address[](1);
        griefBatch[0] = alice;

        for (uint256 i = 0; i < 100; ++i) {
            skip(MIN_ROUND);
            xbtc.mint(address(p2), 1000);
            p2.syncRewards();
            // Attacker spams batchClaimFor([alice]) every round while her pending < 1 satoshi
            if (p2.pendingRewards(alice) == 0) {
                (uint256 paid,) = p2.batchClaimFor(griefBatch);
                assertEq(paid, 0);
            }
        }

        // Across 100 rounds, Alice accumulated ~89 satoshis (instead of 0 before M-1 fix)
        uint256 aliceTotal = p2.pendingRewards(alice) + xbtc.balanceOf(alice);
        assertGe(aliceTotal, 88, "M-1: sub-1-wei accrual across rounds must be preserved");
    }

    function test_M2_MinRoundRewardFloor_DerivedFromPresets_BlocksOneWeiReset_StillCollectsFees() public {
        MockLaunchFactoryWithPresets presetFactory = new MockLaunchFactoryWithPresets();
        MockQuoteERC20 usdc = new MockQuoteERC20("USDC", "USDC", 6);
        presetFactory.setQuotePreset0(address(usdc), 3_000e6); // $3,000 preset0 -> floor = 750_000 ($0.75)

        HolderDividendFactory fPreset = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(presetFactory),
            address(lpLocker),
            swapRouter,
            positionManager,
            v3Factory,
            wokb
        );
        vm.prank(owner);
        fPreset.setTaxRouter(taxRouter);

        // 1. Native OKB pool: 32 ether / 4000 = 0.008 ether (~$0.68, < keeper 0.01756 OKB)
        MockHookedLaunchToken tOkb = new MockHookedLaunchToken(v3Pool);
        vm.prank(address(presetFactory));
        HolderDividendPool pOkb = HolderDividendPool(
            payable(fPreset.deployPoolForLaunch(address(tOkb), v3Pool, wokb))
        );
        tOkb.setDividendPool(address(pOkb));
        assertEq(pOkb.minRoundReward(), 0.008 ether);

        // 2. USDC pool: 3_000e6 / 4000 = 750_000 ($0.75, < keeper $1.50)
        MockHookedLaunchToken tUsdc = new MockHookedLaunchToken(v3Pool);
        vm.prank(address(presetFactory));
        HolderDividendPool pUsdc = HolderDividendPool(
            payable(fPreset.deployPoolForLaunch(address(tUsdc), v3Pool, address(usdc)))
        );
        tUsdc.setDividendPool(address(pUsdc));
        assertEq(pUsdc.minRoundReward(), 750_000);

        // 3. Alice holds for 1 day; Eve sends 1 wei + calls syncRewards() -> must NOT close round or erase weight!
        vm.prank(v3Pool);
        tOkb.transfer(alice, 100 ether);
        skip(1 days);

        // Queue small LP fee below floor (0.002 OKB) in LpLocker: syncRewards MUST still collect it without reverting!
        lpLocker.queueNativeFee{value: 0.002 ether}(address(pOkb));
        (bool ok,) = address(pOkb).call{value: 1}(""); // Eve's 1-wei grief donation
        assertTrue(ok);

        uint256 arrived = pOkb.syncRewards();
        assertEq(arrived, 0.002 ether + 1, "must still collect LpLocker + FeeRouter below floor");
        assertEq(pOkb.roundCount(), 0, "must NOT close round below minRoundReward");
        assertEq(pOkb.undistributed(), 0.002 ether + 1, "collected funds carried for next close");
        (uint256 aliceW,) = pOkb.roundWeight(alice);
        assertEq(aliceW, 100 ether * 1 days, "incumbent weight preserved");

        // 4. Once cumulative undistributed reaches >= 0.008 ether, round closes cleanly
        feeRouter.creditNative{value: 0.006 ether}(address(pOkb));
        pOkb.syncRewards();
        assertEq(pOkb.roundCount(), 1);
        assertApproxEqAbs(pOkb.pendingRewards(alice), 0.008 ether + 1, 1);
    }

    // ── 11. Gas Measurements (Transfer Hook & 100-Holder Batch) ─────────

    function test_Gas_TransferHook_And_100HolderBatch() public {
        _buy(alice, 1_000_000 ether);
        _buy(bob, 1_000_000 ether);
        skip(MIN_ROUND);

        uint256 g0 = gasleft();
        vm.prank(alice);
        token.transfer(bob, 100 ether);
        uint256 warmTransferGas = g0 - gasleft();
        console2.log("GAS_FIRST_ROUND_TRANSFER_WITH_HOOK:", warmTransferGas);
        skip(10);
        uint256 g0b = gasleft();
        vm.prank(alice);
        token.transfer(bob, 100 ether);
        uint256 warmSameRoundGas = g0b - gasleft();
        console2.log("GAS_WARM_SAME_ROUND_TRANSFER_WITH_HOOK:", warmSameRoundGas);

        address coldUser = makeAddr("coldUser");
        uint256 g1 = gasleft();
        vm.prank(v3Pool);
        token.transfer(coldUser, 100 ether);
        uint256 coldBuyGas = g1 - gasleft();
        console2.log("GAS_COLD_BUY_WITH_HOOK:", coldBuyGas);

        address[] memory holders = new address[](100);
        for (uint256 i = 0; i < 100; ++i) {
            holders[i] = address(uint160(0x10000 + i));
            _buy(holders[i], 1000 ether);
        }
        skip(MIN_ROUND);
        _sendNativeFeesAndSync(100 ether);

        uint256 g2 = gasleft();
        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(holders);
        uint256 batch100NativeGas = g2 - gasleft();
        assertEq(paidCount, 100);
        assertGt(totalPaid, 0);
        console2.log("GAS_100_HOLDER_BATCH_NATIVE:", batch100NativeGas);

        MockQuoteERC20 usdc = new MockQuoteERC20("USDC", "USDC", 6);
        MockHookedLaunchToken t2 = new MockHookedLaunchToken(v3Pool);
        vm.prank(launchFactory);
        HolderDividendPool p2 = HolderDividendPool(payable(divFactory.deployPoolForLaunch(address(t2), v3Pool, address(usdc))));
        t2.setDividendPool(address(p2));

        vm.startPrank(v3Pool);
        for (uint256 i = 0; i < 100; ++i) {
            t2.transfer(holders[i], 1000 ether);
        }
        vm.stopPrank();

        skip(MIN_ROUND);
        usdc.mint(address(p2), 1_000_000e6);
        p2.syncRewards();

        uint256 g3 = gasleft();
        vm.prank(keeper);
        (uint256 paidErc20,) = p2.batchClaimFor(holders);
        uint256 batch100Erc20Gas = g3 - gasleft();
        assertEq(paidErc20, 100);
        console2.log("GAS_100_HOLDER_BATCH_ERC20:", batch100Erc20Gas);
    }
}
