// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RealV3Base, IRealPool, PoolTrader} from "./helpers/RealV3Base.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";

interface IV3FactoryLike {
    function createPool(address, address, uint24) external returns (address);
}

interface IPoolInit {
    function initialize(uint160) external;
}

interface IPathRouter {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata) external payable returns (uint256);
}

/// A new coin paired with another OKPad coin ("pair coin"), on the deployed V1.6 contracts and real Uniswap V3.
/// `cat` is the pair coin, `kit` is the new coin priced in it.
contract V1_6PairCoinsTest is RealV3Base {
    address internal constant TREASURY = address(0xFEE);
    address internal alice = address(0xA11CE);
    address internal kitCreator = address(0xCA7);
    uint16 internal constant DEV = 500;

    /// Launches a coin against OKB or the stablecoin and gives its pool about 20,000 dollars of real depth and an hour of history.
    function _pairCoin(address base, bool token0) internal returns (address cat) {
        cat = _launch(base, false, token0, 0);
        uint256 depth = base == address(wokb) ? 240 ether : 20_000e6;
        IERC20(base).transfer(alice, depth);
        _swap(alice, base, cat, depth);
        vm.warp(block.timestamp + 1 hours);
    }

    function _presets(address cat) internal view returns (uint256 p0) {
        // About a tenth of what the pair coin itself is worth, in whole coins.
        p0 = IERC20(cat).totalSupply() / 50;
    }

    function _list(address cat) internal {
        uint256 p0 = _presets(cat);
        factory.setQuote(cat, true, 18, p0, p0 * 100 / 32, p0 * 200 / 32);
    }

    function _launchKit(address cat, bool token0, uint256 buy) internal returns (address kit, uint256 got) {
        uint256 fee = factory.launchFeeOKB();
        vm.deal(kitCreator, 10 ether);
        if (buy > 0) {
            vm.prank(alice);
            IERC20(cat).transfer(kitCreator, buy);
        }
        while (true) {
            bytes32 salt = bytes32(saltSeed++);
            if ((factory.predictToken(kitCreator, "Kit", "KIT", salt) < cat) != token0) continue;
            vm.startPrank(kitCreator);
            IERC20(cat).approve(address(factory), buy);
            (kit,, got) = factory.launchQuoted{value: fee}(
                "Kit", "KIT", "u", address(0), 0, salt, buy > 0 ? 1 : 0, cat, 0, buy
            );
            vm.stopPrank();
            return (kit, got);
        }
    }

    function _route(address who, bytes memory path, address tIn, uint256 amt) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(tIn).approve(address(router), amt);
        out = IPathRouter(address(router)).exactInput(IPathRouter.ExactInputParams(path, who, amt, 1));
        vm.stopPrank();
    }

    /// A deep direct pool between the stablecoin and OKB, as X Layer has, with a conversion route for the stablecoin.
    function _stableRoute() internal {
        address t0 = address(usd) < address(wokb) ? address(usd) : address(wokb);
        address t1 = t0 == address(usd) ? address(wokb) : address(usd);
        address pool = IV3FactoryLike(v3f).createPool(t0, t1, 500);
        // 1 OKB = 84 dollars, in raw units.
        (uint256 a0, uint256 a1) = t0 == address(usd) ? (uint256(84e6), uint256(1 ether)) : (uint256(1 ether), uint256(84e6));
        uint160 s = uint160(_sqrt((a1 << 192) / a0));
        IPoolInit(pool).initialize(s);
        PoolTrader lp = new PoolTrader();
        usd.transfer(address(lp), 50_000_000e6);
        wokb.transfer(address(lp), 500_000 ether);
        lp.add(pool, -887_270, 887_270, 1e18);
        feeRouter.setQuoteConversionRoute(address(usd), 500, address(0), 0, 100, 1e6, 1_000e6);
    }

    function _sqrt(uint256 n) internal pure returns (uint256 x) {
        x = 1 << 128;
        while (true) {
            uint256 y = (x + n / x) >> 1;
            if (y >= x) return x;
            x = y;
        }
    }

    function _lockMain() internal returns (address main) {
        main = _launch(address(wokb), false, true, 0);
        feeRouter.setAndLockMainToken(main);
    }

    /// Launch with a first buy in the pair coin, trades both ways, one-swap trades through both pools, collection,
    /// the 70/10/20 split in the pair coin, and the claims. Every token order and both kinds of base.
    function test_PairLife_allOrders_bothBases() public {
        for (uint256 i; i < 8; ++i) {
            address base = i & 4 == 0 ? address(wokb) : address(usd);
            address cat = _pairCoin(base, i & 1 == 0);
            _list(cat);
            uint256 buy = _presets(cat) / 10;
            (address kit, uint256 got) = _launchKit(cat, i & 2 == 0, buy);
            assertEq(factory.quoteOf(kit), cat);
            assertEq(IERC20(kit).balanceOf(kitCreator), got, "first buy goes to the creator");
            // The page tells the creator q * 0.99 / (q * 0.99 + start) of the supply.
            uint256 spent = buy * 99 / 100;
            assertApproxEqRel(got, 1e27 * spent / (spent + _presets(cat)), 0.02e18, "share the page shows");

            _swap(alice, cat, kit, buy);
            _swap(alice, kit, cat, IERC20(kit).balanceOf(alice) / 2);

            // One swap through both pools and back, as the site does for OKB.
            bytes memory there = abi.encodePacked(base, uint24(10_000), cat, uint24(10_000), kit);
            bytes memory back = abi.encodePacked(kit, uint24(10_000), cat, uint24(10_000), base);
            uint256 pay = base == address(wokb) ? 1 ether : 84e6;
            IERC20(base).transfer(alice, pay);
            uint256 before = IERC20(base).balanceOf(alice);
            uint256 bought = _route(alice, there, base, pay);
            uint256 returned = _route(alice, back, kit, bought);
            assertEq(IERC20(base).balanceOf(alice), before - pay + returned);
            // Four 1% pool fees and nothing else, because no one else traded.
            assertApproxEqRel(returned, pay * 9606 / 10_000, 0.005e18, "only pool fees are lost");
            assertEq(IERC20(cat).balanceOf(address(router)), 0, "nothing stays in the router");

            _checkSplit(cat, kit);
        }
    }

    function _checkSplit(address cat, address kit) internal {
        vm.warp(block.timestamp + 10 minutes);
        uint256 b0 = feeRouter.pendingBuybackQuote(cat);
        uint256 t0 = feeRouter.treasuryFeesQuote(cat);
        uint256 held = IERC20(cat).balanceOf(address(feeRouter));
        locker.collectFeesForToken(kit);
        uint256 total = IERC20(cat).balanceOf(address(feeRouter)) - held;
        uint256 mine = feeRouter.creatorFeesQuote(kitCreator, cat);
        assertGt(total, 0);
        assertEq(feeRouter.treasuryFeesQuote(cat) - t0, total / 10, "10% OKPad");
        assertEq(feeRouter.pendingBuybackQuote(cat) - b0, total / 5, "20% buyback");
        assertEq(mine, total - total / 10 - total / 5, "70% creator");
        assertEq(feeRouter.creatorFeesQuote(creator, cat), 0, "the pair coin's creator earns nothing here");

        uint256 before = IERC20(cat).balanceOf(kitCreator);
        vm.prank(kitCreator);
        feeRouter.claimCreatorFeesQuote(cat);
        assertEq(IERC20(cat).balanceOf(kitCreator) - before, mine);
        uint256 tBefore = IERC20(cat).balanceOf(TREASURY);
        feeRouter.claimTreasuryFeesQuote(cat);
        assertEq(IERC20(cat).balanceOf(TREASURY) - tBefore, total / 10);
        assertEq(IERC20(cat).balanceOf(address(feeRouter)), feeRouter.pendingBuybackQuote(cat), "only the buyback share is left");
    }

    /// The pair coin's own unsold fees sit in the same locker as the new coin's fees in the pair coin.
    function test_ParkedFeesOfPairCoin_untouchedByNewCoin() public {
        address cat = _launch(address(wokb), false, true, 0);
        wokb.transfer(alice, 300 ether);
        uint256 got = _swap(alice, address(wokb), cat, 240 ether);
        _swap(alice, cat, address(wokb), got / 20);
        vm.warp(block.timestamp + 30);
        locker.collectFeesForToken(cat);
        uint256 parked = locker.pendingTokenFees(cat);
        assertGt(parked, 0, "too little history, so the fees wait");

        _list(cat);
        (address kit,) = _launchKit(cat, true, 0);
        for (uint256 i; i < 3; ++i) {
            _swap(alice, cat, kit, _presets(cat) / 20);
            _swap(alice, kit, cat, IERC20(kit).balanceOf(alice) / 3);
            vm.warp(block.timestamp + 5);
            locker.collectFeesForToken(kit);
            assertEq(locker.pendingTokenFees(cat), parked, "the pair coin's own fees stay");
            assertEq(IERC20(cat).balanceOf(address(locker)), parked, "and nothing of the new coin's is left behind");
        }
        uint256 routed = feeRouter.creatorFeesQuote(kitCreator, cat);
        assertGt(routed, 0);

        vm.warp(block.timestamp + 10 minutes);
        uint256 okb = feeRouter.creatorFees(creator);
        locker.collectFeesForToken(cat);
        assertEq(locker.pendingTokenFees(cat), 0, "sold once there is history");
        assertGt(feeRouter.creatorFees(creator), okb, "and paid to the pair coin's creator");
        assertEq(feeRouter.creatorFeesQuote(kitCreator, cat), routed);
        assertEq(IERC20(cat).balanceOf(address(locker)), 0);
    }

    function _earnBuyback(address cat) internal returns (address kit, uint256 pending) {
        (kit,) = _launchKit(cat, true, 0);
        for (uint256 i; i < 3; ++i) {
            _swap(alice, cat, kit, IERC20(cat).balanceOf(alice) / 4);
            _swap(alice, kit, cat, IERC20(kit).balanceOf(alice) / 2);
        }
        vm.warp(block.timestamp + 10 minutes);
        locker.collectFeesForToken(kit);
        pending = feeRouter.pendingBuybackQuote(cat);
        assertGt(pending, 0);
    }

    /// The 20% share waits without a route, a route needs 48 hours, then it turns into OKB for buybacks.
    function _convertAfterRoute(address base) internal {
        _lockMain();
        if (base == address(usd)) _stableRoute();
        feeRouter.lockQuoteConversionRoutes();
        address cat = _pairCoin(base, true);
        _list(cat);
        (address kit, uint256 pending) = _earnBuyback(cat);

        vm.expectRevert(FeeRouter.QuoteRouteNotConfigured.selector);
        feeRouter.convertQuoteToBuyback(cat);
        (address via, uint24 second) = base == address(usd) ? (address(usd), uint24(500)) : (address(0), uint24(0));
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        feeRouter.setQuoteConversionRoute(cat, 10_000, via, second, DEV, pending / 100, pending / 2);

        feeRouter.proposeQuoteConversionRoute(cat, 10_000, via, second, DEV, pending / 100, pending / 2);
        vm.warp(block.timestamp + 48 hours - 1);
        vm.expectRevert(FeeRouter.QuoteRouteDelayNotElapsed.selector);
        feeRouter.executeQuoteConversionRoute(cat);
        assertEq(feeRouter.pendingBuybackQuote(cat), pending, "nothing is lost while waiting");
        vm.warp(block.timestamp + 1);
        feeRouter.executeQuoteConversionRoute(cat);

        uint256 okb = feeRouter.pendingBuybackOKB();
        (uint256 spent, uint256 added,) = feeRouter.convertQuoteToBuyback(cat);
        assertGt(spent, 0);
        assertGt(added, 0);
        assertEq(feeRouter.pendingBuybackQuote(cat), pending - spent);
        assertEq(feeRouter.pendingBuybackOKB(), okb + added);
        assertGt(IERC20(cat).balanceOf(address(feeRouter)), feeRouter.creatorFeesQuote(kitCreator, cat), "claims stay covered");
        assertEq(factory.quoteOf(kit), cat);
    }

    function test_BuybackShare_convertsAfter48hRoute_okbBase() public {
        _convertAfterRoute(address(wokb));
    }

    function test_BuybackShare_convertsAfter48hRoute_stableBase() public {
        _convertAfterRoute(address(usd));
    }

    /// Dumping the pair coin right before a conversion stops the conversion instead of selling cheap.
    function test_Conversion_refusesDumpedPairCoin() public {
        _lockMain();
        feeRouter.lockQuoteConversionRoutes();
        address cat = _pairCoin(address(wokb), true);
        _list(cat);
        (, uint256 pending) = _earnBuyback(cat);
        feeRouter.proposeQuoteConversionRoute(cat, 10_000, address(0), 0, DEV, pending / 100, pending / 2);
        vm.warp(block.timestamp + 48 hours);
        feeRouter.executeQuoteConversionRoute(cat);

        uint256 bag = IERC20(cat).balanceOf(alice);
        uint256 okb = wokb.balanceOf(alice);
        uint256 out = _swap(alice, cat, address(wokb), bag / 3);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        feeRouter.convertQuoteToBuyback(cat);
        assertEq(feeRouter.pendingBuybackQuote(cat), pending);
        // Once the price is back, the same conversion goes through.
        _swap(alice, address(wokb), cat, out);
        assertEq(wokb.balanceOf(alice), okb);
        assertLt(IERC20(cat).balanceOf(alice), bag, "the attempt cost the attacker two pool fees");
        feeRouter.convertQuoteToBuyback(cat);
    }

    /// A dump that stays inside the 5% limit, around the largest conversion the listing tool sets (about 100 dollars),
    /// costs the attacker more in pool fees than the worse price gives back.
    function test_Conversion_sandwichInsideLimit_losesMoney() public {
        _lockMain();
        feeRouter.lockQuoteConversionRoutes();
        address cat = _pairCoin(address(wokb), true);
        _list(cat);
        (, uint256 pending) = _earnBuyback(cat);
        uint256 clip = 1.2 ether * 1e30 / _spot(cat); // 1.2 OKB is about 100 dollars
        assertLt(clip, pending);
        feeRouter.proposeQuoteConversionRoute(cat, 10_000, address(0), 0, DEV, clip, clip);
        vm.warp(block.timestamp + 48 hours);
        feeRouter.executeQuoteConversionRoute(cat);

        uint256 catBefore = IERC20(cat).balanceOf(alice);
        uint256 okbBefore = wokb.balanceOf(alice);
        // Dump until just above the limit.
        uint256 sold;
        for (uint256 i; i < 40; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 next = sold + catBefore / 400;
            _swap(alice, cat, address(wokb), next);
            try feeRouter.convertQuoteToBuyback(cat) returns (uint256 spent, uint256, uint256) {
                assertGt(spent, 0);
                vm.revertToState(snap);
                sold = next;
            } catch {
                vm.revertToState(snap);
                break;
            }
        }
        assertGt(sold, 0, "some dump still fits");
        _swap(alice, cat, address(wokb), sold);
        feeRouter.convertQuoteToBuyback(cat);
        _swap(alice, address(wokb), cat, wokb.balanceOf(alice) - okbBefore);
        assertLt(IERC20(cat).balanceOf(alice), catBefore, "the attacker ends with fewer coins");
    }

    /// The new coin's price and first buy are fixed in units of the pair coin, so moving the pair coin's own pool
    /// changes what they are worth in dollars and nothing else.
    function test_PumpedPairCoin_doesNotChangeNewCoinInPairUnits() public {
        address cat = _pairCoin(address(wokb), true);
        _list(cat);
        uint256 buy = _presets(cat) / 10;
        uint256 snap = vm.snapshotState();
        (address kit, uint256 fair) = _launchKit(cat, true, buy);
        uint256 price = _spot(kit);
        vm.revertToState(snap);

        address whale = address(0x3A1E);
        wokb.transfer(whale, 2_000 ether);
        uint256 catPrice = _spot(cat);
        _swap(whale, address(wokb), cat, 2_000 ether);
        assertGt(_spot(cat), catPrice * 10, "pumped more than ten times");
        (address kit2, uint256 got) = _launchKit(cat, true, buy);
        assertEq(got, fair, "same first buy");
        assertEq(_spot(kit2), price, "same price in the pair coin");
    }

    /// Turning a pair coin off stops new launches with it. Everything that exists keeps working.
    function test_Delisted_existingCoinsKeepWorking() public {
        _lockMain();
        feeRouter.lockQuoteConversionRoutes();
        address cat = _pairCoin(address(wokb), true);
        _list(cat);
        (address kit, uint256 pending) = _earnBuyback(cat);
        feeRouter.proposeQuoteConversionRoute(cat, 10_000, address(0), 0, DEV, pending / 100, pending);
        vm.warp(block.timestamp + 48 hours);
        feeRouter.executeQuoteConversionRoute(cat);

        uint256 p0 = _presets(cat);
        factory.setQuote(cat, false, 18, p0, p0 * 100 / 32, p0 * 200 / 32);
        uint256 fee = factory.launchFeeOKB();
        vm.prank(kitCreator);
        vm.expectRevert(DirectLaunchFactory.QuoteNotAllowed.selector);
        factory.launchQuoted{value: fee}("Late", "LATE", "u", address(0), 0, bytes32(uint256(9)), 0, cat, 0, 0);

        _swap(alice, cat, kit, p0 / 20);
        _swap(alice, kit, cat, IERC20(kit).balanceOf(alice));
        vm.warp(block.timestamp + 10 minutes);
        locker.collectFeesForToken(kit);
        uint256 before = IERC20(cat).balanceOf(kitCreator);
        vm.prank(kitCreator);
        feeRouter.claimCreatorFeesQuote(cat);
        assertGt(IERC20(cat).balanceOf(kitCreator), before);
        (uint256 spent,,) = feeRouter.convertQuoteToBuyback(cat);
        assertGt(spent, 0);
    }

    /// Why the listing tool only accepts coins paired with OKB or a stablecoin: a coin that is itself priced in a pair
    /// coin has no conversion route of its own.
    function test_ChainedPair_hasNoConversionRoute() public {
        address cat = _pairCoin(address(wokb), true);
        _list(cat);
        (address kit,) = _launchKit(cat, true, 0);
        vm.expectRevert(FeeRouter.NoRoute.selector);
        feeRouter.proposeQuoteConversionRoute(kit, 10_000, address(0), 0, DEV, 1, 1);
        // Through the pair coin: works only once the pair coin has a direct route of its own.
        vm.expectRevert(FeeRouter.InvalidIntermediate.selector);
        feeRouter.proposeQuoteConversionRoute(kit, 10_000, cat, 10_000, DEV, 1, 1);
        // A pair is fixed at launch, so two coins can never be paired with each other.
        assertEq(factory.quoteOf(cat), address(wokb));
        assertEq(factory.quoteOf(kit), cat);
    }
}
