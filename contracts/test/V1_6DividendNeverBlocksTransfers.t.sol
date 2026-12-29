// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {
    MockPositionManager,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice ERC-20 quote token that can freeze individual accounts, pause globally, or even revert on balanceOf.
contract HostileQuoteERC20 is ERC20("HostileUSD", "HUSD") {
    mapping(address => bool) public frozen;
    bool public globalPause;
    bool public revertBalanceOf;

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function freeze(address account) external {
        frozen[account] = true;
    }

    function setGlobalPause(bool paused) external {
        globalPause = paused;
    }

    function setRevertBalanceOf(bool flag) external {
        revertBalanceOf = flag;
    }

    function balanceOf(address account) public view override returns (uint256) {
        if (revertBalanceOf) revert("balanceOf broken");
        return super.balanceOf(account);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (globalPause) revert("globally paused");
        if (frozen[from] || frozen[to]) revert("account frozen");
        super._update(from, to, value);
    }
}

/// @notice Holder contract that transfers LaunchpadToken inside receive() during an active claim() / batchClaimFor().
contract ReentrantTransferHolder {
    LaunchpadToken public immutable token;
    address public immutable target;
    uint256 public immutable transferAmount;
    bool public transferAttempted;
    bool public transferSucceeded;

    constructor(LaunchpadToken token_, address target_, uint256 transferAmount_) {
        token = token_;
        target = target_;
        transferAmount = transferAmount_;
    }

    function triggerClaim(HolderDividendPool pool) external returns (uint256) {
        return pool.claim();
    }

    receive() external payable {
        if (!transferAttempted && token.balanceOf(address(this)) >= transferAmount) {
            transferAttempted = true;
            transferSucceeded = token.transfer(target, transferAmount);
        }
    }
}

/// @title V1_6DividendNeverBlocksTransfersTest
/// @notice Proves HolderDividendPool can NEVER block a buy, sell, P2P transfer, or burn of LaunchpadToken
///         under frozen/paused/broken quote tokens, reentrant transfers during claim, 100+ closed rounds,
///         or extreme timestamps and amounts.
contract V1_6DividendNeverBlocksTransfersTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    HostileQuoteERC20 internal hostileQuote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal alice = address(0x1001);
    address internal bob = address(0x1002);

    function setUp() public {
        vm.warp(100_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        hostileQuote = new HostileQuoteERC20();

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb),
            address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(hostileQuote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 50 ether);
        vm.deal(address(this), 500 ether);
        vm.deal(address(wokb), 500 ether);
    }

    function _launch(address quoteAsset, bytes32 salt)
        internal
        returns (LaunchpadToken token, HolderDividendPool pool, address v3Pool)
    {
        vm.prank(creator);
        (address t,,) = factory.launchQuoted{value: 0.01 ether}(
            "FreeTok", "FREE", "", address(divFactory), 0, salt, 0, quoteAsset, 0, 0
        );
        token = LaunchpadToken(t);
        pool = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        v3Pool = v3Factory.getPool(t, quoteAsset, 10_000);
        uint256 npmBal = token.balanceOf(address(npm));
        if (npmBal > 0) {
            vm.prank(address(npm));
            token.transfer(v3Pool, npmBal);
        }
    }

    /// @notice 1. Frozen / globally paused quote token (freezing pool, buyer, seller) NEVER blocks buy/sell/transfer/burn.
    function test_NeverBlocks_FrozenAndPausedQuoteToken() public {
        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(hostileQuote), bytes32("nb-frozen"));

        // Alice buys from V3 pool
        vm.prank(v3Pool);
        token.transfer(alice, 10_000_000 ether);

        // Accrue and distribute rewards in Round 1
        skip(600);
        hostileQuote.mint(address(pool), 500e6);
        pool.syncRewards();
        assertGt(pool.pendingRewards(alice), 0);

        // Now freeze alice, bob, AND the dividend pool itself, plus globally pause the quote token!
        hostileQuote.freeze(alice);
        hostileQuote.freeze(bob);
        hostileQuote.freeze(address(pool));
        hostileQuote.setGlobalPause(true);

        // Buy (v3Pool -> bob) MUST succeed
        vm.prank(v3Pool);
        assertTrue(token.transfer(bob, 5_000_000 ether));
        assertEq(token.balanceOf(bob), 5_000_000 ether);

        // P2P transfer (alice -> bob) MUST succeed
        vm.prank(alice);
        assertTrue(token.transfer(bob, 3_000_000 ether));
        assertEq(token.balanceOf(bob), 8_000_000 ether);

        // Sell (alice -> v3Pool, full exit) MUST succeed
        vm.prank(alice);
        assertTrue(token.transfer(v3Pool, 7_000_000 ether));
        assertEq(token.balanceOf(alice), 0);

        // Burn (bob) MUST succeed
        vm.prank(bob);
        token.burn(2_000_000 ether);
        assertEq(token.balanceOf(bob), 6_000_000 ether);
    }

    /// @notice 2. Quote token reverting even on balanceOf() and transfer() NEVER blocks token transfers.
    function test_NeverBlocks_BrokenQuoteRevertingOnBalanceOf() public {
        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(hostileQuote), bytes32("nb-broken"));

        hostileQuote.setRevertBalanceOf(true);
        hostileQuote.setGlobalPause(true);

        // Even though syncRewards() would revert because _assetBalance() calls balanceOf(),
        // buys, sells, P2P transfers, and burns MUST NEVER revert.
        vm.prank(v3Pool);
        assertTrue(token.transfer(alice, 1_000_000 ether));
        vm.prank(alice);
        assertTrue(token.transfer(bob, 400_000 ether));
        vm.prank(bob);
        assertTrue(token.transfer(v3Pool, 400_000 ether));
        vm.prank(alice);
        token.burn(600_000 ether);

        assertEq(token.balanceOf(alice), 0);
        assertEq(token.balanceOf(bob), 0);
        assertEq(pool.totalEligibleSupply(), 0);
    }

    /// @notice 3. Reentrant token transfer inside receive() during active claim() / batchClaimFor() MUST succeed.
    function test_NeverBlocks_TransferDuringActiveClaimReentrancy() public {
        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nb-reenter"));

        ReentrantTransferHolder holder = new ReentrantTransferHolder(token, bob, 500_000 ether);
        vm.prank(v3Pool);
        token.transfer(address(holder), 2_000_000 ether);

        skip(600);
        (bool ok,) = address(pool).call{value: 2 ether}("");
        assertTrue(ok);
        pool.syncRewards();

        // holder.claim() enters nonReentrant, sends native OKB to holder.receive(),
        // which calls token.transfer(bob, 500_000 ether) -> onTokenTransfer() while claim() is on the stack!
        uint256 claimed = holder.triggerClaim(pool);
        assertGt(claimed, 0);
        assertTrue(holder.transferAttempted(), "reentrant transfer was not attempted");
        assertTrue(holder.transferSucceeded(), "reentrant transfer failed");
        assertEq(token.balanceOf(bob), 500_000 ether);
        assertEq(token.balanceOf(address(holder)), 1_500_000 ether);
        assertEq(pool.eligibleBalance(bob), 500_000 ether);
        assertEq(pool.eligibleBalance(address(holder)), 1_500_000 ether);
    }

    /// @notice 4. O(1) transfer hook gas bound: after 100 closed rounds with zero interaction,
    ///         a passive holder's sell/transfer still executes in constant bounded gas (< 150k gas).
    function test_NeverBlocks_O1GasBoundAfter100ClosedRounds() public {
        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nb-100rounds"));

        vm.prank(v3Pool);
        token.transfer(alice, 10_000_000 ether);

        for (uint256 r = 0; r < 100; ++r) {
            skip(300);
            (bool ok,) = address(pool).call{value: 0.02 ether}("");
            assertTrue(ok);
            pool.syncRewards();
        }
        assertEq(pool.roundCount(), 100);

        // Alice sells after 100 untouched rounds
        vm.prank(alice);
        uint256 g0 = gasleft();
        token.transfer(v3Pool, 5_000_000 ether);
        uint256 gasUsed = g0 - gasleft();

        emit log_named_uint("Transfer gas after 100 untouched rounds", gasUsed);
        assertLt(gasUsed, 150_000, "transfer hook gas must stay O(1) and well below 150k");
        assertGt(pool.pendingRewards(alice), 1.9 ether);
    }

    /// @notice 5. Edge cases: zero transfer, self-transfer, full 1B supply buy/transfer/sell,
    ///         transfers to burn/excluded addresses, and +50 year timestamps NEVER revert.
    function test_NeverBlocks_EdgeCases_ZeroSelfMaxSupplyBurnsFarFuture() public {
        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(wokb), bytes32("nb-edge"));

        // Zero transfer & self-transfer
        vm.prank(alice);
        assertTrue(token.transfer(bob, 0));
        vm.prank(alice);
        assertTrue(token.transfer(alice, 0));

        // Full 1B supply buy
        uint256 fullSupply = token.balanceOf(v3Pool);
        assertEq(fullSupply, 1_000_000_000 ether);
        vm.prank(v3Pool);
        assertTrue(token.transfer(alice, fullSupply));

        // Self-transfer of full supply
        vm.prank(alice);
        assertTrue(token.transfer(alice, fullSupply));

        // +50 years warp (tests uint64 timestamp & weight multiplication safety)
        skip(50 * 365 days);

        // Transfers to excluded/burn addresses + P2P + sell back to v3Pool
        vm.startPrank(alice);
        assertTrue(token.transfer(pool.DEAD_ADDRESS(), 1_000 ether));
        assertTrue(token.transfer(pool.BURN_ADDRESS_ONE(), 1_000 ether));
        assertTrue(token.transfer(address(pool), 1_000 ether));
        assertTrue(token.transfer(bob, 100_000_000 ether));
        token.burn(1_000 ether);
        assertTrue(token.transfer(v3Pool, token.balanceOf(alice)));
        vm.stopPrank();

        assertEq(token.balanceOf(alice), 0);
        assertEq(token.balanceOf(bob), 100_000_000 ether);
        assertEq(pool.eligibleBalance(bob), 100_000_000 ether);
    }

    /// @notice 6. Fuzz: random buys, P2P transfers, sells, burns, freezes, and round closes NEVER block any valid transfer.
    function testFuzz_NeverBlocks_RandomBuySellTransferBurn(
        uint256 buyA,
        uint256 buyB,
        uint256 p2pAmt,
        uint256 sellA,
        uint256 burnB,
        uint256 dt,
        bool freezeAll
    ) public {
        buyA = bound(buyA, 1, 400_000_000 ether);
        buyB = bound(buyB, 1, 400_000_000 ether);
        dt = bound(dt, 1, 365 days);

        (LaunchpadToken token, HolderDividendPool pool, address v3Pool) =
            _launch(address(hostileQuote), bytes32("nb-fuzz"));

        vm.prank(v3Pool);
        assertTrue(token.transfer(alice, buyA));
        vm.prank(v3Pool);
        assertTrue(token.transfer(bob, buyB));

        skip(dt);
        if (dt >= 300) {
            hostileQuote.mint(address(pool), 100e6);
            pool.syncRewards();
        }

        if (freezeAll) {
            hostileQuote.freeze(alice);
            hostileQuote.freeze(bob);
            hostileQuote.freeze(address(pool));
            hostileQuote.setGlobalPause(true);
            hostileQuote.setRevertBalanceOf(true);
        }

        p2pAmt = bound(p2pAmt, 0, buyA);
        vm.prank(alice);
        assertTrue(token.transfer(bob, p2pAmt));

        uint256 remA = token.balanceOf(alice);
        sellA = bound(sellA, 0, remA);
        vm.prank(alice);
        assertTrue(token.transfer(v3Pool, sellA));

        uint256 remB = token.balanceOf(bob);
        burnB = bound(burnB, 0, remB);
        vm.prank(bob);
        token.burn(burnB);

        assertEq(pool.eligibleBalance(alice), token.balanceOf(alice));
        assertEq(pool.eligibleBalance(bob), token.balanceOf(bob));
    }
}
