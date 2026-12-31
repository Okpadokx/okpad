// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {RealV3Base, IRealNpm} from "./helpers/RealV3Base.sol";

/// Random trading, transfers, collection, payouts and time against real Uniswap V3 bytecode.
/// Tokens: OKB dividends, 6-decimal dividends, 5% taxed OKB without dividends, and one quoted in another launch token.
contract RealV3Handler is RealV3Base {
    address[] public tks;
    address[] public actors;
    uint256[] public pids;
    uint128[] public liq0;
    uint256 public trades;
    uint256 public closes;

    function init() external {
        setUp();
        tks.push(_launch(address(wokb), true, true, 0));
        tks.push(_launch(address(usd), true, false, 100));
        tks.push(_launch(address(wokb), false, false, 500));
        factory.setQuote(tks[2], true, 18, 1_000_000 ether, 3_000_000 ether, 6_000_000 ether);
        tks.push(_launch(tks[2], true, true, 0));
        for (uint256 i = 1; i <= 5; ++i) {
            address a = address(uint160(0xA000 + i));
            actors.push(a);
            vm.deal(a, 10_000 ether);
            wokb.transfer(a, 10_000 ether);
            usd.mint(a, 1e12);
            _swap(a, address(wokb), tks[2], 5 ether);
        }
        for (uint256 i; i < 4; ++i) {
            uint256 id = locker.positionOf(tks[i]);
            pids.push(id);
            liq0.push(_liq(id));
        }
    }

    function _liq(uint256 id) internal view returns (uint128 l) {
        (,,,,,,, l,,,,) = IRealNpm(npm).positions(id);
    }

    function buy(uint256 t, uint256 a, uint256 amt, bool taxed) external {
        address tk = tks[t % 4];
        address who = actors[a % 5];
        address q = factory.quoteOf(tk);
        uint256 bal = IERC20(q).balanceOf(who);
        amt = bound(amt, 1, q == address(wokb) ? 60 ether : q == address(usd) ? 5_000e6 : 2_000_000 ether);
        if (amt > bal) return;
        if (taxed) {
            vm.startPrank(who);
            if (q == address(wokb)) {
                if (amt > who.balance) return vm.stopPrank();
                taxRouter.buyWithOkb{value: amt}(tk, 0);
            } else {
                IERC20(q).approve(address(taxRouter), amt);
                taxRouter.buyWithQuote(tk, amt, 0);
            }
            vm.stopPrank();
        } else {
            _swap(who, q, tk, amt);
        }
        ++trades;
    }

    function sell(uint256 t, uint256 a, uint256 bps, bool taxed) external {
        address tk = tks[t % 4];
        address who = actors[a % 5];
        uint256 amt = IERC20(tk).balanceOf(who) * bound(bps, 1, 10_000) / 10_000;
        if (amt < 1 ether) return;
        if (taxed) {
            vm.startPrank(who);
            IERC20(tk).approve(address(taxRouter), amt);
            taxRouter.sellForQuote(tk, amt, 0);
            vm.stopPrank();
        } else {
            _swap(who, tk, factory.quoteOf(tk), amt);
        }
        ++trades;
    }

    function move(uint256 t, uint256 a, uint256 b, uint256 bps) external {
        address tk = tks[t % 4];
        address who = actors[a % 5];
        uint256 amt = IERC20(tk).balanceOf(who) * bound(bps, 0, 10_000) / 10_000;
        vm.prank(who);
        IERC20(tk).transfer(actors[b % 5], amt);
    }

    function wait_(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 0, 3 hours));
    }

    function collect(uint256 t, uint256 s) external {
        address tk = tks[t % 4];
        vm.warp(block.timestamp + bound(s, 0, 400));
        address d = divFactory.poolOf(tk);
        if (d == address(0)) {
            try locker.collectFeesForToken(tk) {} catch {}
        } else {
            uint256 r = HolderDividendPool(payable(d)).currentRound();
            HolderDividendPool(payable(d)).syncRewards(); // must never revert
            if (HolderDividendPool(payable(d)).currentRound() > r) ++closes;
        }
    }

    function sellParked(uint256 t, uint256 bps) external {
        address tk = tks[t % 4];
        uint256 p = locker.pendingTokenFees(tk) * bound(bps, 1, 10_000) / 10_000;
        vm.prank(creator);
        try locker.swapPendingTokenFees(tk, p, 1) {} catch {}
    }

    function pay(uint256 t, uint256 a, bool batch) external {
        address d = divFactory.poolOf(tks[t % 4]);
        if (d == address(0)) return;
        if (batch) HolderDividendPool(payable(d)).batchClaimFor(actors);
        else try HolderDividendPool(payable(d)).claimFor(actors[a % 5]) {} catch {}
    }

    function claimFees(bool quoteSide) external {
        vm.startPrank(creator);
        if (quoteSide) {
            try feeRouter.claimCreatorFeesQuote(tks[2]) {} catch {}
        } else {
            try feeRouter.claimCreatorFees() {} catch {}
            try feeRouter.claimTreasuryFees() {} catch {}
        }
        vm.stopPrank();
    }

    // ── Checks ──

    function checkRouter() external view {
        uint256 owed = feeRouter.creatorFees(creator) + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB();
        for (uint256 i; i < 4; ++i) owed += feeRouter.creatorFees(divFactory.poolOf(tks[i]));
        require(address(feeRouter).balance >= owed, "FeeRouter OKB");
        address[2] memory qs = [address(usd), tks[2]];
        for (uint256 k; k < 2; ++k) {
            address q = qs[k];
            uint256 o = feeRouter.creatorFeesQuote(creator, q) + feeRouter.treasuryFeesQuote(q)
                + feeRouter.pendingBuybackQuote(q);
            for (uint256 i; i < 4; ++i) o += feeRouter.creatorFeesQuote(divFactory.poolOf(tks[i]), q);
            require(IERC20(q).balanceOf(address(feeRouter)) >= o, "FeeRouter quote");
        }
    }

    function checkPools() external view {
        for (uint256 i; i < 4; ++i) {
            address p = divFactory.poolOf(tks[i]);
            if (p == address(0)) continue;
            HolderDividendPool d = HolderDividendPool(payable(p));
            uint256 owed = d.undistributed() + d.streamedReserve();
            uint256 elig;
            for (uint256 a; a < 5; ++a) {
                owed += d.pendingRewards(actors[a]);
                elig += d.eligibleBalance(actors[a]);
                require(d.eligibleBalance(actors[a]) == IERC20(tks[i]).balanceOf(actors[a]), "eligible balance");
            }
            require(elig == d.totalEligibleSupply(), "eligible supply");
            uint256 bal = d.rewardAsset() == address(0) ? p.balance : IERC20(d.rewardAsset()).balanceOf(p);
            require(d.totalReceived() - d.totalClaimed() <= bal, "pool balance");
            require(owed <= bal, "pool owes more than it holds");
        }
    }

    function checkLocker() external view {
        for (uint256 i; i < 4; ++i) {
            require(IRealNpm(npm).ownerOf(pids[i]) == address(locker), "NFT left the locker");
            require(IRealNpm(npm).getApproved(pids[i]) == address(0), "NFT approved");
            require(_liq(pids[i]) == liq0[i], "liquidity changed");
            require(IERC20(tks[i]).balanceOf(address(locker)) >= locker.pendingTokenFees(tks[i]), "parked fees missing");
        }
    }

    /// Every holder sells everything, one after another. Call inside a snapshot.
    function sellEverything() external {
        for (uint256 k; k < 4; ++k) {
            address tk = tks[3 - k]; // the token quoted in tks[2] first
            for (uint256 a; a < 5; ++a) {
                uint256 b = IERC20(tk).balanceOf(actors[a]);
                if (b < 1 ether) continue;
                uint256 out = _swap(actors[a], tk, factory.quoteOf(tk), b);
                require(IERC20(tk).balanceOf(actors[a]) == 0 && (out > 0 || b < 1e6 ether), "holder could not sell");
            }
        }
    }
}

contract V1_6RealV3InvariantTest is Test {
    RealV3Handler internal h;

    function setUp() public {
        h = new RealV3Handler();
        vm.deal(address(h), 1);
        h.init();
        bytes4[] memory s = new bytes4[](8);
        s[0] = h.buy.selector;
        s[1] = h.sell.selector;
        s[2] = h.move.selector;
        s[3] = h.wait_.selector;
        s[4] = h.collect.selector;
        s[5] = h.sellParked.selector;
        s[6] = h.pay.selector;
        s[7] = h.claimFees.selector;
        targetContract(address(h));
        targetSelector(FuzzSelector({addr: address(h), selectors: s}));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 120
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_solvent_locked_sellable() public {
        h.checkRouter();
        h.checkPools();
        h.checkLocker();
        uint256 snap = vm.snapshotState();
        h.sellEverything();
        vm.revertToState(snap);
    }
}
