// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {BurnMap} from "../../src/addons/BurnMap.sol";
import {TaxRouter} from "../../src/TaxRouter.sol";
import {INonfungiblePositionManager, ISwapRouter02} from "../../src/interfaces/uniswap/IUniswapV3.sol";
import {BurnMapBase} from "./BurnMapBase.sol";

/// Coin that calls back into the map while it is being bought or burned.
contract ReentrantCoin is ERC20("Evil", "EVIL") {
    BurnMap internal map;
    address internal other;
    bool internal swallow;
    bytes public lastError;
    uint256 public attempts;

    constructor() {
        _mint(msg.sender, 1e30);
    }

    function arm(BurnMap map_, address other_, bool swallow_) external payable {
        (map, other, swallow) = (map_, other_, swallow_);
    }

    function _update(address from, address to, uint256 v) internal override {
        super._update(from, to, v);
        if (address(map) == address(0) || to != 0x000000000000000000000000000000000000dEaD) return;
        ++attempts;
        try map.take{value: 0.005 ether}(1, other, type(uint256).max, 1, block.timestamp) {}
        catch (bytes memory reason) {
            lastError = reason;
            if (!swallow) {
                assembly {
                    revert(add(reason, 0x20), mload(reason))
                }
            }
        }
    }
}

/// A launch factory that answers whatever its author likes.
contract HostileFactory {
    address public wokb;
    address public swapRouter;
    uint16 public extraTaxBpsOf_;
    address public only;

    constructor(address wokb_, address swapRouter_) {
        (wokb, swapRouter) = (wokb_, swapRouter_);
    }

    function set(address only_, uint16 tax) external {
        (only, extraTaxBpsOf_) = (only_, tax);
    }

    function isLaunchToken(address t) external view returns (bool) {
        return only == address(0) || t == only;
    }

    function quoteOf(address) external view returns (address) {
        return wokb;
    }

    function extraTaxBpsOf(address) external view returns (uint16) {
        return extraTaxBpsOf_;
    }

    function feeRecipientOf(address) external view returns (address) {
        return address(this);
    }
}

/// A tax router that keeps the OKB. It can hand over coins it already had.
contract HostileTaxRouter {
    address public factory;
    address public wokb;
    address public swapRouter;
    uint256 public give;

    constructor(address f, address w, address r) {
        (factory, wokb, swapRouter) = (f, w, r);
    }

    function setGive(uint256 g) external {
        give = g;
    }

    function buyWithOkb(address token, uint256) external payable returns (uint256) {
        if (give > 0) IERC20(token).transfer(msg.sender, give);
        return give;
    }
}

/// Fee sink for a real TaxRouter over a made-up factory.
contract FeeSink {
    function routeFee(address, address) external payable {}
}

contract Bomb {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

/// A caller without a receive function: the map must never need to pay it.
contract NoReceive {
    function go(BurnMap map, uint16 tile, address coin) external payable returns (uint256) {
        return map.take{value: msg.value}(tile, coin, type(uint256).max, 1, block.timestamp);
    }
}

/// Buys a coin, takes tiles with it and sells the coins again, all at once.
contract PricePusher {
    function go(
        BurnMap map,
        ISwapRouter02 router,
        address wokb,
        address coin,
        uint256 bought,
        uint256 perTile,
        uint16 count
    ) external payable {
        router.exactInputSingle{value: bought}(
            ISwapRouter02.ExactInputSingleParams(wokb, coin, 10_000, address(this), bought, 0, 0)
        );
        for (uint16 i; i < count; ++i) {
            map.take{value: perTile}(i, coin, type(uint256).max, 1, block.timestamp);
        }
        uint256 held = IERC20(coin).balanceOf(address(this));
        IERC20(coin).approve(address(router), held);
        router.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams(coin, wokb, 10_000, address(this), held, 0, 0)
        );
    }
}

contract BurnMapAttacksTest is BurnMapBase {
    HostileFactory internal hostile;

    /// A map with a made-up factory in front of the real ones.
    function _hostileMap(address coin, uint16 tax, bool realTaxRouter) internal returns (HostileTaxRouter bad) {
        hostile = new HostileFactory(address(wokb), address(router));
        hostile.set(coin, tax);
        IBurnMap.Suite[] memory s = new IBurnMap.Suite[](3);
        address tr;
        if (realTaxRouter) {
            tr = address(new TaxRouter(address(hostile), address(new FeeSink()), address(router), address(wokb)));
        } else {
            bad = new HostileTaxRouter(address(hostile), address(wokb), address(router));
            tr = address(bad);
        }
        s[0] = IBurnMap.Suite(address(hostile), tr);
        (s[1], s[2]) = (_suites()[0], _suites()[1]);
        map = new BurnMap(s, address(wokb), address(router));
    }

    /// Real pool at price 1 that sells coins only up to 1 tick spacing above it.
    function _thinPool(address coin, uint256 coins) internal returns (address pool) {
        bool t0 = coin < address(wokb);
        (address a, address b) = t0 ? (coin, address(wokb)) : (address(wokb), coin);
        pool = INonfungiblePositionManager(npm).createAndInitializePoolIfNecessary(a, b, 10_000, uint160(1 << 96));
        IERC20(coin).approve(npm, coins);
        INonfungiblePositionManager(npm)
            .mint(
                INonfungiblePositionManager.MintParams(
                    a,
                    b,
                    10_000,
                    t0 ? int24(200) : int24(-400),
                    t0 ? int24(400) : int24(-200),
                    t0 ? coins : 0,
                    t0 ? 0 : coins,
                    0,
                    0,
                    address(this),
                    block.timestamp
                )
            );
    }

    // ── Reentrancy ──

    function test_attack_reentrantCoin_isStopped() public {
        ReentrantCoin evil = new ReentrantCoin();
        address real = _okbCoin(factory, 0, true);
        _thinPool(address(evil), 1e24);
        _hostileMap(address(evil), 0, false);
        evil.arm{value: 1 ether}(map, real, false);
        vm.prank(alice);
        vm.expectRevert(); // the pool wraps the coin's error
        map.take{value: MIN}(0, address(evil), NO_LIMIT, 1, block.timestamp);
        assertEq(_tile(0).coin, address(0));

        evil.arm(map, real, true);
        _take(alice, 0, address(evil), MIN);
        assertEq(evil.attempts(), 1);
        assertEq(bytes4(evil.lastError()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(_tile(1).coin, address(0), "no tile taken from inside");
        assertEq(map.statsOf(real).captures, 0);
        _assertEmpty(address(evil));
    }

    function test_attack_reentrantCoin_throughTaxRouter_isStopped() public {
        ReentrantCoin evil = new ReentrantCoin();
        address real = _okbCoin(factory, 0, true);
        _thinPool(address(evil), 1e24);
        _hostileMap(address(evil), 500, true);
        evil.arm{value: 1 ether}(map, real, true);
        uint256 burned = _take(alice, 0, address(evil), MIN);
        assertEq(evil.attempts(), 1);
        assertEq(bytes4(evil.lastError()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(burned, _dead(address(evil)));
        assertEq(map.statsOf(real).captures, 0);
    }

    function test_callerWithoutReceive_canTake() public {
        address a = _okbCoin(factory, 0, true);
        address b = _okbCoin(factory, 500, true);
        NoReceive c = new NoReceive();
        c.go{value: 1 ether}(map, 0, a);
        c.go{value: 1 ether}(map, 1, b);
        assertEq(address(c).balance, 0);
        _assertEmpty(a);
    }

    // ── Things sent to the map ──

    function test_attack_strayCoinsAndOkb_changeNothing() public {
        address plain = _okbCoin(factory, 0, true);
        address taxed = _okbCoin(factory, 500, true);
        wokb.transfer(bob, 100 ether);
        _swap(bob, address(wokb), plain, 10 ether);
        _swap(bob, address(wokb), taxed, 10 ether);

        uint256 snap = vm.snapshotState();
        uint256 cleanPlain = _take(alice, 0, plain, 1 ether);
        uint256 cleanTaxed = _take(alice, 1, taxed, 1 ether);
        vm.revertToState(snap);

        vm.startPrank(bob);
        IERC20(plain).transfer(address(map), 1e24);
        IERC20(taxed).transfer(address(map), 1e24);
        IERC20(plain).transfer(DEAD, 1e24);
        IERC20(taxed).transfer(DEAD, 1e24);
        wokb.transfer(address(map), 1 ether);
        (bool ok,) = address(map).call{value: 1 ether}("");
        assertFalse(ok, "plain OKB is refused");
        vm.stopPrank();
        new Bomb{value: 1 ether}(payable(address(map)));
        assertEq(address(map).balance, 1 ether, "forced in");

        assertEq(_take(alice, 0, plain, 1 ether), cleanPlain, "stats cannot be faked");
        assertEq(_take(alice, 1, taxed, 1 ether), cleanTaxed);
        assertEq(map.statsOf(plain).burned, cleanPlain);
        assertEq(map.statsOf(taxed).burned, cleanTaxed);
        assertEq(address(map).balance, 1 ether, "forced OKB is not spent for anyone");
        assertEq(IERC20(plain).balanceOf(address(map)), 1e24);
        assertEq(IERC20(taxed).balanceOf(address(map)), 1e24);

        vm.prank(alice);
        vm.expectRevert(IBurnMap.PriceTooLow.selector);
        map.take(2, plain, NO_LIMIT, 1, block.timestamp);
    }

    /// SwapRouter02 pays from its own OKB first. OKB left there by others must not change what the caller gets.
    function test_attack_strayOkbInSwapRouter() public {
        address plain = _okbCoin(factory, 0, true);
        address taxed = _okbCoin(factory, 500, true);
        uint256 snap = vm.snapshotState();
        uint256 cleanPlain = _take(alice, 0, plain, 1 ether);
        uint256 cleanTaxed = _take(alice, 1, taxed, 1 ether);
        vm.revertToState(snap);
        vm.deal(address(router), 5 ether);
        uint256 before = alice.balance;
        assertEq(_take(alice, 0, plain, 1 ether), cleanPlain);
        assertEq(_take(alice, 1, taxed, 1 ether), cleanTaxed);
        assertEq(before - alice.balance, 2 ether);
        assertEq(address(map).balance, 0);
        assertEq(wokb.balanceOf(address(map)), 0);
    }

    // ── Pool without enough coins ──

    /// What SwapRouter02 does by itself: it keeps the OKB of the unfilled part, free for anyone to take.
    function test_reference_swapRouterKeepsUnusedOkb() public {
        PlainCoin c = new PlainCoin();
        _thinPool(address(c), 1 ether);
        router.exactInputSingle{value: 10 ether}(
            ISwapRouter02.ExactInputSingleParams(address(wokb), address(c), 10_000, DEAD, 10 ether, 0, 0)
        );
        assertGt(address(router).balance, 8 ether);
    }

    function _checkDrained(uint16 tax) internal {
        PlainCoin c = new PlainCoin();
        address pool = _thinPool(address(c), 1 ether);
        _hostileMap(address(c), tax, true);
        assertGt(_take(alice, 0, address(c), 0.1 ether), 0, "works while coins are left");
        uint256 before = alice.balance;
        IBurnMap.CoinStats memory s = map.statsOf(address(c));
        vm.startPrank(alice);
        vm.expectRevert(IBurnMap.PoolCannotFill.selector);
        map.take{value: 10 ether}(1, address(c), NO_LIMIT, 1, block.timestamp);
        vm.stopPrank();
        // Buy the rest. Now the pool has nothing to sell at any price.
        wokb.transfer(bob, 10 ether);
        _swap(bob, address(wokb), address(c), 10 ether);
        assertLe(c.balanceOf(pool), 1);
        vm.prank(alice);
        vm.expectRevert(bytes("SPL")); // Uniswap's own error for a price that is already at its limit
        map.take{value: MIN}(1, address(c), NO_LIMIT, 0, block.timestamp);
        assertEq(alice.balance, before, "all OKB back");
        assertEq(keccak256(abi.encode(map.statsOf(address(c)))), keccak256(abi.encode(s)), "nothing recorded");
        assertEq(address(map).balance, 0);
        assertEq(_tile(1).coin, address(0));
    }

    /// The edge itself: a millionth less than the pool can take works, a millionth more is refused.
    function _checkEdge(uint16 tax) internal {
        PlainCoin c = new PlainCoin();
        _thinPool(address(c), 1 ether);
        _hostileMap(address(c), tax, true);
        uint256 snap = vm.snapshotState();
        router.exactInputSingle{value: 10 ether}(
            ISwapRouter02.ExactInputSingleParams(address(wokb), address(c), 10_000, DEAD, 10 ether, 0, 0)
        );
        uint256 most = (10 ether - address(router).balance) * 10_000 / (10_000 - tax);
        vm.revertToState(snap);
        vm.prank(alice);
        vm.expectRevert(IBurnMap.PoolCannotFill.selector);
        map.take{value: most * 1_000_001 / 1_000_000}(0, address(c), NO_LIMIT, 1, block.timestamp);
        _take(alice, 0, address(c), most * 999_999 / 1_000_000);
        _assertEmpty(address(c));
    }

    function test_attack_almostDrainedPool_edge() public {
        _checkEdge(0);
        _checkEdge(500);
    }

    function test_attack_drainedPool_plain() public {
        _checkDrained(0);
    }

    function test_attack_drainedPool_taxed() public {
        _checkDrained(500);
    }

    // ── A hostile entry in the factory list ──

    /// It claims a real coin and keeps the OKB, with or without handing over coins it bought before.
    function test_attack_hostileFactory_cannotKeepTheOkb() public {
        address real = _okbCoin(factory, 0, true);
        HostileTaxRouter bad = _hostileMap(real, 500, false);
        wokb.transfer(bob, 10 ether);
        _swap(bob, address(wokb), real, 1 ether);
        vm.prank(bob);
        IERC20(real).transfer(address(bad), 1e24);
        for (uint256 i; i < 2; ++i) {
            bad.setGive(i * 1e24);
            vm.prank(alice);
            vm.expectRevert(IBurnMap.PoolCannotFill.selector);
            map.take{value: 1 ether}(0, real, NO_LIMIT, 0, block.timestamp);
        }
        assertEq(address(bad).balance, 0);
        assertEq(map.statsOf(real).burned, 0);
    }

    /// Its own made-up coin cannot touch the totals of real coins, only take tiles at the normal price.
    function test_attack_hostileFactory_coinPaysLikeAnyOther() public {
        PlainCoin c = new PlainCoin();
        _thinPool(address(c), 100 ether);
        _hostileMap(address(c), 0, false);
        address real = _okbCoin(factory, 0, true);
        _take(alice, 0, real, 1 ether);
        IBurnMap.CoinStats memory s = map.statsOf(real);
        vm.prank(bob);
        vm.expectRevert(IBurnMap.PriceTooLow.selector);
        map.take{value: 1 ether}(0, address(c), NO_LIMIT, 1, block.timestamp);
        _take(bob, 0, address(c), 1.25 ether);
        s.tiles = 0;
        assertEq(keccak256(abi.encode(map.statsOf(real))), keccak256(abi.encode(s)));
    }

    // ── Sandwich ──

    function testFuzz_attack_sandwich_minCoinsOutHolds(uint96 rawFront, bool taxed) public {
        address coin = _okbCoin(factory, taxed ? 500 : 0, true);
        uint256 snap = vm.snapshotState();
        uint256 expected = _take(alice, 0, coin, 1 ether);
        vm.revertToState(snap);
        uint256 min = expected * 97 / 100;
        uint256 front = bound(rawFront, 0.01 ether, 1_000 ether);
        wokb.transfer(bob, front);
        _swap(bob, address(wokb), coin, front);
        vm.prank(alice);
        try map.take{value: 1 ether}(0, coin, NO_LIMIT, min, block.timestamp) returns (uint256 burned) {
            assertGe(burned, min);
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), IBurnMap.TooFewCoins.selector);
            assertEq(alice.balance, 100_000 ether, "nothing lost but gas");
        }
    }

    // ── Limits stated in docs/burn-map.md ──

    /// OKB a holder gets for all of its coins after a 1 OKB tile, minus what it would get without the tile.
    function _holderGain(uint256 bought) internal returns (uint256 gained) {
        address coin = _okbCoin(factory, 0, true);
        wokb.transfer(bob, bought);
        _swap(bob, address(wokb), coin, bought);
        uint256 snap = vm.snapshotState();
        uint256 without = _swap(bob, coin, address(wokb), IERC20(coin).balanceOf(bob));
        vm.revertToState(snap);
        _take(alice, uint16(bought / 1 ether % 100), coin, 1 ether);
        gained = _swap(bob, coin, address(wokb), IERC20(coin).balanceOf(bob)) - without;
        emit log_named_decimal_uint("OKB the holder gains from a 1 OKB tile", gained, 18);
    }

    /// The OKB stays in the coin's pool, so holders who sell afterwards can take it out. The larger the holder, the
    /// larger the part, and a holder can be the caller. It is never more than was spent.
    function test_limit_largeHolders_gainFromABurn() public {
        uint256 small = _holderGain(1 ether);
        uint256 large = _holderGain(20 ether);
        uint256 huge = _holderGain(2_500 ether);
        assertLt(small, large);
        assertLt(large, huge);
        assertLt(huge, 1 ether);
    }

    /// Buys, takes tiles and sells everything in one transaction. `cost` is what the coin's fee recipient is out of
    /// pocket after collecting its share of the pool fees.
    function _pushPrices(uint256 bought, uint256 perTile, uint16 count) internal returns (uint256 cost) {
        address coin = _okbCoin(factory, 0, true);
        PricePusher pusher = new PricePusher();
        uint256 sent = bought + perTile * count;
        pusher.go{value: sent}(map, router, address(wokb), coin, bought, perTile, count);
        locker.collectFeesForToken(coin);
        cost = sent - wokb.balanceOf(address(pusher)) - feeRouter.creatorFees(factory.feeRecipientOf(coin));
        assertEq(map.priceOf(0), perTile * 125 / 100);
        assertEq(map.priceOf(count - 1), perTile * 125 / 100);
        emit log_named_decimal_uint("cost of the higher prices in OKB", cost, 18);
    }

    function test_limit_pricesCanBePushedUpCheaply() public {
        uint256 snap = vm.snapshotState();
        assertLt(_pushPrices(1_000 ether, 1 ether, 100), 5 ether);
        vm.revertToState(snap);
        assertLt(_pushPrices(3_000 ether, 1_000 ether, 1), 15 ether);
    }

    /// OKB above the price is spent too.
    function test_overpaying_isSpent_notRefunded() public {
        address coin = _okbCoin(factory, 0, true);
        uint256 before = alice.balance;
        _take(alice, 0, coin, 3 ether);
        assertEq(before - alice.balance, 3 ether);
        assertEq(map.priceOf(0), 3.75 ether);
    }
}

contract PlainCoin is ERC20("Plain", "P") {
    constructor() {
        _mint(msg.sender, 1e30);
    }
}
