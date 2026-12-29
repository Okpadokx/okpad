// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Minimal standalone setup matching DividendFeeRoutingTest without duplicating its inherited tests.
abstract contract V15ReviewBase is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal creator = address(0xC0FFEE);

    function setUp() public virtual {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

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

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.deal(creator, 100 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _launchDividendWokb(uint16 extraTaxBps, bytes32 salt)
        internal
        returns (address token, uint256 posId, address divPool)
    {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivToken", "DIV", "ipfs://div", address(divFactory), 0, salt, 0, address(wokb), extraTaxBps, 0
        );
        divPool = factory.feeRecipientOf(token);
    }
}

/// @notice Random buys, sells, dust, self-transfers, burns, fees, syncs and claims against the real token + pool.
contract PoolHandler is Test {
    IERC20 public t;
    HolderDividendPool public d;
    address public v3;
    address[] public a;
    uint256 public moves;

    constructor(IERC20 t_, HolderDividendPool d_, address v3_) {
        t = t_;
        d = d_;
        v3 = v3_;
        for (uint160 i = 1; i <= 7; i++) {
            a.push(address(0x9000 + i));
        }
        vm.deal(address(this), 1e30);
    }

    function n() external view returns (uint256) {
        return a.length;
    }

    function _w(uint256 s) internal {
        skip(bound(s, 0, 3 days));
    }

    function buy(uint256 i, uint256 v, uint256 s) external {
        _w(s);
        v = bound(v, 0, t.balanceOf(v3));
        vm.prank(v3);
        t.transfer(a[i % 7], v);
        moves++;
    }

    function buyDust(uint256 i, uint256 s) external {
        _w(s);
        if (t.balanceOf(v3) == 0) return;
        vm.prank(v3);
        t.transfer(a[i % 7], 1);
        moves++;
    }

    function sell(uint256 i, uint256 v, uint256 s, bool all_) external {
        _w(s);
        address u = a[i % 7];
        uint256 b = t.balanceOf(u);
        v = all_ ? b : bound(v, 0, b);
        vm.prank(u);
        t.transfer(v3, v);
        moves++;
    }

    function send(uint256 i, uint256 j, uint256 v, uint256 s, bool all_) external {
        _w(s);
        address u = a[i % 7];
        uint256 b = t.balanceOf(u);
        v = all_ ? b : bound(v, 0, b);
        vm.prank(u);
        t.transfer(a[j % 7], v);
        moves++;
    }

    function burn(uint256 i, uint256 v) external {
        address u = a[i % 7];
        v = bound(v, 0, t.balanceOf(u));
        vm.prank(u);
        (bool ok,) = address(t).call(abi.encodeWithSignature("burn(uint256)", v));
        require(ok, "burn blocked");
    }

    function fee(uint256 v, uint256 s) external {
        _w(s);
        v = bound(v, 1, 1e24);
        (bool ok,) = address(d).call{value: v}("");
        require(ok);
    }

    function sync(uint256 s) external {
        _w(s);
        try d.syncRewards() {} catch {}
    }

    function claim(uint256 i, uint256 s) external {
        _w(s);
        address u = a[i % 7];
        if (d.pendingRewards(u) == 0) return;
        vm.prank(u);
        d.claim();
    }

    function batch() external {
        d.batchClaimFor(a);
    }
}

/// @notice Review stateful invariants: pool can always pay what it owes, eligible balances stay exact,
///         and afterInvariant proves every holder can claim and exit in full without ever being blocked.
contract V15PoolInvariants is StdInvariant, V15ReviewBase {
    PoolHandler internal h;
    HolderDividendPool internal d;
    IERC20 internal t;

    function setUp() public override {
        super.setUp();
        (address tk,, address dp) = _launchDividendWokb(0, bytes32("inv"));
        t = IERC20(tk);
        d = HolderDividendPool(payable(dp));
        npm.seedRouter(tk, d.v3Pool(), 700_000_000 ether);
        h = new PoolHandler(t, d, d.v3Pool());
        targetContract(address(h));
    }

    function _sum() internal view returns (uint256 s) {
        for (uint256 i; i < 7; i++) {
            s += d.pendingRewards(h.a(i));
        }
    }

    function invariant_canAlwaysPay() public view {
        assertLe(_sum() + d.undistributed(), address(d).balance);
    }

    function invariant_balancesMatch() public view {
        uint256 s;
        for (uint256 i; i < 7; i++) {
            assertEq(d.eligibleBalance(h.a(i)), t.balanceOf(h.a(i)));
            s += t.balanceOf(h.a(i));
        }
        assertEq(s, d.totalEligibleSupply());
    }

    function afterInvariant() public {
        emit log_named_uint("rounds closed", d.roundCount());
        emit log_named_uint("eligible supply", d.totalEligibleSupply() / 1e18);
        for (uint256 i; i < 7; i++) {
            address u = h.a(i);
            if (d.pendingRewards(u) > 0) {
                vm.prank(u);
                d.claim();
            }
            uint256 b = t.balanceOf(u);
            address v = d.v3Pool();
            vm.prank(u);
            t.transfer(v, b);
        }
        assertEq(d.totalEligibleSupply(), 0);
    }
}

/// @notice Review attack checks (non-regression subset; test_B and test_C regressions are added alongside V1.6 src fixes).
contract V15Attacks is V15ReviewBase {
    address internal loyal = address(0x1001);
    address internal whale = address(0x1002);

    function _s(address tk, uint256 p, uint256 tokenFees, uint256 okb) internal {
        (,, address t0,,,,,,,,,) = npm.positions(p);
        if (okb > 0) {
            wokb.deposit{value: okb}();
            wokb.transfer(address(npm), okb);
        }
        if (t0 == tk) {
            npm.accrueFees(p, uint128(tokenFees), uint128(okb));
        } else {
            npm.accrueFees(p, uint128(okb), uint128(tokenFees));
        }
    }

    /// @notice Plain late buy: entering 1s before a 7-day round closes must earn ~nothing (< 0.002%).
    function test_A_LateBuyerPlain() public {
        vm.warp(1e6);
        vm.deal(address(this), 1000 ether);
        (address tk, uint256 p, address dp) = _launchDividendWokb(0, bytes32("a"));
        HolderDividendPool d = HolderDividendPool(payable(dp));
        address v = d.v3Pool();
        npm.seedRouter(tk, v, 700_000_000 ether);

        vm.prank(v);
        IERC20(tk).transfer(loyal, 1_000_000 ether);
        skip(7 days);
        _s(tk, p, 0, 10 ether);

        vm.prank(v);
        IERC20(tk).transfer(whale, 9_000_000 ether);
        skip(1);
        d.syncRewards();

        uint256 whalePending = d.pendingRewards(whale);
        uint256 loyalPending = d.pendingRewards(loyal);
        emit log_named_decimal_uint("plain late buyer OKB", whalePending, 18);
        emit log_named_decimal_uint("loyal OKB", loyalPending, 18);
        assertLt(whalePending * 50_000, loyalPending, "plain late buyer must earn < 0.002%");
    }
}
