// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {RealV3Base, PoolTrader} from "./helpers/RealV3Base.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";

interface IV3FactoryCreate {
    function createPool(address, address, uint24) external returns (address);
}

interface IPoolStart {
    function initialize(uint160) external;
}

/// Calls a buyback or conversion and re-enters from the OKB reward payment.
contract RewardReentrant {
    FeeRouter internal immutable router;
    LpLocker internal immutable locker;
    address internal immutable token;
    address internal immutable quote;
    bool internal immutable reject;
    bool public entered;
    bool public feesRouted;
    uint256 public blocked;

    constructor(FeeRouter r, LpLocker l, address t, address q, bool reject_) {
        router = r;
        locker = l;
        token = t;
        quote = q;
        reject = reject_;
    }

    function poke() external returns (uint256 spent, uint256 burned, uint256 reward) {
        return router.pokeBuyback();
    }

    function convert() external returns (uint256 spent, uint256 added, uint256 reward) {
        return router.convertQuoteToBuyback(quote);
    }

    function _try(bytes memory data) internal {
        (bool ok, bytes memory why) = address(router).call(data);
        if (!ok && bytes4(why) == ReentrancyGuard.ReentrancyGuardReentrantCall.selector) ++blocked;
    }

    receive() external payable {
        require(!reject);
        entered = true;
        _try(abi.encodeCall(FeeRouter.pokeBuyback, ()));
        _try(abi.encodeCall(FeeRouter.convertQuoteToBuyback, (quote)));
        _try(abi.encodeCall(FeeRouter.claimCreatorFees, ()));
        _try(abi.encodeCall(FeeRouter.claimCreatorFeesQuote, (quote)));
        _try(abi.encodeCall(FeeRouter.claimTreasuryFees, ()));
        _try(abi.encodeCall(FeeRouter.claimTreasuryFeesQuote, (quote)));
        // routeFee has no guard of its own. The locker may still credit real fees here.
        try locker.collectFeesForToken(token) returns (uint256 routed) {
            feesRouted = routed > 0;
        } catch {}
    }
}

contract FeeRouterMath is FeeRouter {
    constructor() FeeRouter(address(1), address(1), address(1), address(1), address(1)) {}

    function avg(int56 delta, uint32 window) external pure returns (uint160) {
        return _sqrtFromCumulative(delta, window);
    }
}

contract LpLockerMath is LpLocker {
    constructor() LpLocker(address(1), address(1), address(1), address(1), address(1)) {}

    function avg(int56 delta, uint32 window) external pure returns (uint160) {
        return _sqrtFromCumulative(delta, window);
    }
}

/// Behaviour behind the High static-analysis findings in FeeRouter and LpLocker, on real Uniswap V3 bytecode.
contract V1_6HighFindingsTriageTest is RealV3Base {
    address internal alice = address(0xA11CE);
    address internal main;
    address internal usdCoin;

    function _sqrt(uint256 n) internal pure returns (uint256 x) {
        x = 1 << 128;
        while (true) {
            uint256 y = (x + n / x) >> 1;
            if (y >= x) return x;
            x = y;
        }
    }

    /// A main coin and a stablecoin coin with traded pools, buyback money in both assets and an hour of history.
    function _setUpMoney() internal {
        main = _launch(address(wokb), false, true, 0);
        usdCoin = _launch(address(usd), false, true, 0);
        feeRouter.setAndLockMainToken(main);

        address t0 = address(usd) < address(wokb) ? address(usd) : address(wokb);
        address t1 = t0 == address(usd) ? address(wokb) : address(usd);
        address pool = IV3FactoryCreate(v3f).createPool(t0, t1, 500);
        (uint256 a0, uint256 a1) =
            t0 == address(usd) ? (uint256(84e6), uint256(1 ether)) : (uint256(1 ether), uint256(84e6));
        IPoolStart(pool).initialize(uint160(_sqrt((a1 << 192) / a0)));
        PoolTrader lp = new PoolTrader();
        usd.transfer(address(lp), 50_000_000e6);
        wokb.transfer(address(lp), 500_000 ether);
        lp.add(pool, -887_270, 887_270, 1e18);
        feeRouter.setQuoteConversionRoute(address(usd), 500, address(0), 0, 100, 1e6, 1_000e6);

        wokb.transfer(alice, 1_000 ether);
        usd.transfer(alice, 50_000e6);
        _swap(alice, address(wokb), main, 400 ether);
        _swap(alice, address(usd), usdCoin, 50_000e6);

        vm.deal(address(locker), 100 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 100 ether}(main, creator);
        usd.transfer(address(locker), 10_000e6);
        vm.startPrank(address(locker));
        usd.approve(address(feeRouter), 10_000e6);
        feeRouter.routeFeeToken(usdCoin, creator, address(usd), 10_000e6);
        vm.stopPrank();
        vm.warp(block.timestamp + 1 hours);
    }

    function _booksMatch() internal view {
        assertEq(
            address(feeRouter).balance,
            feeRouter.creatorFees(creator) + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB(),
            "OKB held equals OKB owed"
        );
        assertEq(
            usd.balanceOf(address(feeRouter)),
            feeRouter.creatorFeesQuote(creator, address(usd)) + feeRouter.treasuryFeesQuote(address(usd))
                + feeRouter.pendingBuybackQuote(address(usd)),
            "quote held equals quote owed"
        );
    }

    function test_Buyback_reentryFromReward_booksMatch() public {
        _setUpMoney();
        RewardReentrant c = new RewardReentrant(feeRouter, locker, main, address(usd), false);
        uint256 before = feeRouter.pendingBuybackOKB();
        uint256 fees = feeRouter.totalFeesCollected();
        (uint256 spent, uint256 burned, uint256 reward) = c.poke();
        assertTrue(c.entered());
        assertTrue(c.feesRouted(), "fees were credited during the callback");
        assertEq(c.blocked(), 6, "every guarded entry refused");
        uint256 routed = feeRouter.totalFeesCollected() - fees;
        assertEq(feeRouter.pendingBuybackOKB(), before - spent - reward + routed / 5, "credit made in the callback kept");
        assertEq(address(c).balance, reward);
        assertEq(IERC20(main).balanceOf(feeRouter.BURN_ADDRESS()), burned);
        _booksMatch();
        vm.expectRevert(FeeRouter.CooldownNotElapsed.selector);
        feeRouter.pokeBuyback();
    }

    function test_Conversion_reentryFromReward_booksMatch() public {
        _setUpMoney();
        RewardReentrant c = new RewardReentrant(feeRouter, locker, main, address(usd), false);
        uint256 before = feeRouter.pendingBuybackOKB();
        uint256 pending = feeRouter.pendingBuybackQuote(address(usd));
        uint256 fees = feeRouter.totalFeesCollected();
        (uint256 spent, uint256 added, uint256 reward) = c.convert();
        assertTrue(c.entered());
        assertTrue(c.feesRouted(), "fees were credited during the callback");
        assertEq(c.blocked(), 6, "every guarded entry refused");
        uint256 routed = feeRouter.totalFeesCollected() - fees;
        assertEq(feeRouter.pendingBuybackOKB(), before + added + routed / 5, "credit made in the callback kept");
        assertEq(feeRouter.pendingBuybackQuote(address(usd)), pending - spent);
        assertEq(address(c).balance, reward);
        _booksMatch();
    }

    function test_RefusedReward_returnsToBudget() public {
        _setUpMoney();
        RewardReentrant c = new RewardReentrant(feeRouter, locker, main, address(usd), true);
        uint256 before = feeRouter.pendingBuybackOKB();
        (uint256 spent,, uint256 reward) = c.poke();
        assertEq(reward, 0);
        assertEq(feeRouter.pendingBuybackOKB(), before - spent);
        (, uint256 added, uint256 reward2) = c.convert();
        assertEq(reward2, 0);
        assertEq(feeRouter.pendingBuybackOKB(), before - spent + added);
        _booksMatch();
    }

    /// Balances sent in from outside are in both the before and the after reading, so they cannot count as output.
    function test_StrayBalances_doNotCountAsSwapResult() public {
        _setUpMoney();
        uint256 snap = vm.snapshotState();
        (uint256 spent, uint256 burned,) = feeRouter.pokeBuyback();
        (uint256 qSpent, uint256 added,) = feeRouter.convertQuoteToBuyback(address(usd));
        uint256 routed = locker.collectFeesForToken(main);
        vm.revertToState(snap);

        wokb.transfer(address(feeRouter), 7 ether);
        usd.transfer(address(feeRouter), 777e6);
        uint256 gift = IERC20(main).balanceOf(alice) / 10;
        vm.startPrank(alice);
        IERC20(main).transfer(address(feeRouter), gift);
        IERC20(main).transfer(address(locker), gift);
        vm.stopPrank();

        (uint256 spent2, uint256 burned2,) = feeRouter.pokeBuyback();
        (uint256 qSpent2, uint256 added2,) = feeRouter.convertQuoteToBuyback(address(usd));
        uint256 routed2 = locker.collectFeesForToken(main);
        assertEq(spent2, spent);
        assertEq(burned2, burned);
        assertEq(qSpent2, qSpent);
        assertEq(added2, added);
        assertEq(routed2, routed);
    }

    function testFuzz_GuardedSwap_onlyTheLockerItself(address who) public {
        vm.assume(who != address(locker));
        vm.prank(who);
        vm.expectRevert(LpLocker.OnlySelf.selector);
        locker.executeGuardedSwap(address(1), address(2), 1, 0, 0, 0);
    }

    /// Highest tick whose LaunchMath sqrt price still fits in uint160. Same BadTick limit as getSqrtRatioAtTick.
    function _maxValidSqrtTick() internal view returns (int24 lo) {
        lo = 0;
        int24 hi = type(int24).max;
        while (lo < hi) {
            int24 mid = int24(int256(lo) + (int256(hi) - int256(lo) + 1) / 2);
            try this.sqrtAt(mid) returns (uint160) {
                lo = mid;
            } catch {
                hi = mid - 1;
            }
        }
    }

    /// Lowest tick LaunchMath.getSqrtRatioAtTick accepts.
    function _minValidSqrtTick() internal view returns (int24 hi) {
        int24 lo = type(int24).min;
        hi = 0;
        while (lo < hi) {
            int24 mid = int24(int256(lo) + (int256(hi) - int256(lo)) / 2);
            try this.sqrtAt(mid) returns (uint160) {
                hi = mid;
            } catch {
                lo = mid + 1;
            }
        }
    }

    /// The remainder test in _sqrtFromCumulative rounds the average tick down. It is not a source of randomness.
    function testFuzz_AverageTick_roundsDown(int24 tick, uint32 window, uint32 extra) public {
        tick = int24(bound(tick, _minValidSqrtTick(), _maxValidSqrtTick()));
        window = uint32(bound(window, 1, 7_200));
        extra = uint32(bound(extra, 0, window - 1));
        int56 delta = int56(tick) * int56(uint56(window)) + int56(uint56(extra));
        uint160 want = LaunchMath.getSqrtRatioAtTick(tick);
        assertEq(new FeeRouterMath().avg(delta, window), want);
        assertEq(new LpLockerMath().avg(delta, window), want);
    }

    /// CI seed 0x74b67b997028f40c0c7f7fb5bd96d7b597ca112a3d2c1a490f21f2ad1277ee4f on PR 224
    /// produced raw tick -887273. bound wrapped that value onto 887271, whose price does not fit in uint160.
    function test_AverageTick_roundsDown_ciSeed() public {
        testFuzz_AverageTick_roundsDown(-887_273, 0, 0);
        int24 maxTick = _maxValidSqrtTick();
        assertGt(this.sqrtAt(maxTick), 0);
        vm.expectRevert(LaunchMath.BadTick.selector);
        this.sqrtAt(maxTick + 1);
    }

    function sqrtAt(int24 tick) external pure returns (uint160) {
        return LaunchMath.getSqrtRatioAtTick(tick);
    }

    /// LaunchMath uses 1.00005 for the square root of 1.0001, so its prices drift from Uniswap's by up to about 0.11%
    /// (square root) at the ends, and the last few positive ticks do not fit in uint160 and revert.
    function test_TickMath_driftAndLastTicks() public {
        assertApproxEqRel(uint256(this.sqrtAt(-887_272)), 4295128739, 0.0012e18);
        // Every tick a launch can use as a range end works.
        assertGt(this.sqrtAt(887_200), 0);
        int24 last = 887_272;
        while (true) {
            try this.sqrtAt(last) {
                break;
            } catch {
                --last;
            }
        }
        assertGe(last, 887_200);
        assertLt(last, 887_272);
        vm.expectRevert(LaunchMath.BadTick.selector);
        this.sqrtAt(last + 1);
    }

    /// Before the first buy, a coin that sorts above its quote has no liquidity beyond its start price, so anyone can
    /// park the price at the last tick. Fee collection then reverts, and works again once those seconds leave the window.
    function test_PriceParkedAtLastTick_onlyDelaysCollection() public {
        address tk = _launch(address(wokb), false, false, 0);
        address pool = _pool(tk);
        PoolTrader t = new PoolTrader();
        wokb.transfer(address(t), 1 ether);
        vm.warp(block.timestamp + 100);
        (int256 a0, int256 a1) = t.swap(pool, false, 1, MAX_S);
        assertEq(a0, 0);
        assertEq(a1, 0);
        assertGt(_tick(tk), 887_200);
        vm.warp(block.timestamp + 400);

        wokb.transfer(alice, 20 ether);
        uint256 got = _swap(alice, address(wokb), tk, 10 ether);
        _swap(alice, tk, address(wokb), got / 2);
        assertLt(_tick(tk), 887_200, "one ordinary buy brings the price back");
        vm.expectRevert(LaunchMath.BadTick.selector);
        locker.collectFeesForToken(tk);

        // Selling everything back cannot reach the empty range again: the pool fee stays out of the liquidity.
        uint256 snap = vm.snapshotState();
        _swap(alice, tk, address(wokb), IERC20(tk).balanceOf(alice));
        assertLt(_tick(tk), 887_200);
        vm.revertToState(snap);

        vm.warp(block.timestamp + 301);
        assertGt(locker.collectFeesForToken(tk), 0, "nothing was lost");
        assertGt(feeRouter.creatorFees(creator), 0);
    }
}
