// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RealV3Base} from "../helpers/RealV3Base.sol";
import {CoinBurner} from "../../src/addons/CoinBurner.sol";
import {CoinBurnerFactory} from "../../src/addons/CoinBurnerFactory.sol";
import {VerifyCoinBurner} from "../../script/VerifyCoinBurner.s.sol";
import {ICoinBurner} from "../../src/addons/ICoinBurner.sol";

/// CoinBurner against the real OKPad contracts and the real Uniswap V3 bytecode.
contract CoinBurnerTest is RealV3Base {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    CoinBurnerFactory internal burners;
    address internal trader = address(0x7AADE4);
    uint256 internal now_ = 1_800_000_000;

    function setUp() public override {
        super.setUp();
        burners = new CoinBurnerFactory(address(factory));
        wokb.transfer(trader, 1_000_000 ether);
        usd.mint(trader, 1e15);
        btc.mint(trader, 1e15);
    }

    function _skip(uint256 s) internal {
        now_ += s;
        vm.warp(now_);
    }

    function _launchBurn(address q, bool wantToken0, uint16 tax) internal returns (address tk) {
        uint256 fee = factory.launchFeeOKB();
        while (true) {
            bytes32 salt = bytes32(saltSeed++);
            address predicted = factory.predictToken(creator, "T", "T", salt);
            if ((predicted < q) != wantToken0) continue;
            address to = burners.burnerFor(predicted);
            vm.prank(creator);
            (tk,,) = factory.launchQuoted{value: fee}("T", "T", "u", to, 0, salt, 0, q, tax, 0);
            assertEq(tk, predicted);
            return tk;
        }
    }

    /// Trades both ways so that fees exist, then lets the price settle.
    function _trade(address tk, address q, uint256 amount) internal {
        uint256 got = _swap(trader, q, tk, amount);
        _skip(60);
        _swap(trader, tk, q, got / 2);
        _skip(31 minutes);
    }

    function _amount(address q) internal view returns (uint256) {
        return q == address(wokb) ? 5 ether : q == address(usd) ? 500e6 : 500_000;
    }

    function _roundTrip(address q, bool token0, uint16 tax) internal {
        address tk = _launchBurn(q, token0, tax);
        assertTrue(burners.usesBurner(tk));
        _trade(tk, q, _amount(q));
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        assertEq(address(b), burners.burnerFor(tk));
        assertEq(b.coin(), tk);
        assertEq(b.quote(), q);

        uint256 deadBefore = IERC20(tk).balanceOf(DEAD);
        uint256 creatorBefore = creator.balance;
        vm.prank(address(0xB0B));
        (uint256 spent, uint256 burned) = b.burn();
        assertGt(spent, 0);
        assertGt(burned, 0);
        assertEq(IERC20(tk).balanceOf(DEAD) - deadBefore, burned);
        assertEq(IERC20(tk).balanceOf(address(b)), 0);
        assertEq(b.totalSpent(), spent);
        assertEq(b.totalBurned(), burned);
        assertEq(creator.balance, creatorBefore);
        assertEq(address(b).balance, 0);
        assertEq(IERC20(q).allowance(address(b), address(router)), 0);
    }

    function test_EveryPairAndOrderBuysAndBurns() public {
        address[3] memory quotes = [address(wokb), address(usd), address(btc)];
        for (uint256 i; i < 3; ++i) {
            _roundTrip(quotes[i], true, 0);
            _roundTrip(quotes[i], false, 0);
            _roundTrip(quotes[i], i == 1, 500);
        }
    }

    function test_FeesFromBeforeTheBurnerExistsAreUsed() public {
        address tk = _launchBurn(address(wokb), true, 0);
        _trade(tk, address(wokb), 5 ether);
        locker.collectFeesForToken(tk);
        uint256 credit = feeRouter.creatorFees(burners.burnerFor(tk));
        assertGt(credit, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        assertEq(b.pending(), credit);
        (uint256 spent,) = b.burn();
        // The burn first collects what the first collection left, so there is a little more than the credit.
        assertGe(spent + b.pending(), credit);
        assertGe(b.totalSpent(), credit);
    }

    function test_FactoryBurnCreatesOnceThenBurns() public {
        address tk = _launchBurn(address(usd), true, 0);
        _trade(tk, address(usd), 500e6);
        assertEq(burners.burnerOf(tk), address(0));
        (uint256 spent, uint256 burned) = burners.burn(tk);
        address b = burners.burnerFor(tk);
        assertEq(burners.burnerOf(tk), b);
        assertEq(IERC20(tk).balanceOf(DEAD), burned);
        assertEq(CoinBurner(payable(b)).totalSpent(), spent);
        vm.expectRevert(ICoinBurner.TooSoon.selector);
        burners.burn(tk);
        _trade(tk, address(usd), 500e6);
        burners.burn(tk);
        address plain = _launch(address(wokb), false, true, 0);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.burn(plain);
    }

    function test_CooldownAndNothingToBurn() public {
        address tk = _launchBurn(address(wokb), false, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        vm.expectRevert(ICoinBurner.NoPriceHistory.selector);
        b.burn();
        _skip(3 minutes);
        vm.expectRevert(ICoinBurner.NothingToBurn.selector);
        b.burn();
        _trade(tk, address(wokb), 5 ether);
        b.burn();
        vm.deal(address(b), 1 ether);
        _skip(5 minutes - 1);
        vm.expectRevert(ICoinBurner.TooSoon.selector);
        b.burn();
        _skip(1);
        b.burn();
    }

    function test_GiftOfOkbBuysAndBurns() public {
        address tk = _launchBurn(address(wokb), true, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        _skip(10 minutes);
        (bool ok,) = address(b).call{value: 0.01 ether}("");
        assertTrue(ok);
        (uint256 spent, uint256 burned) = b.burn();
        assertEq(spent, 0.01 ether);
        assertGt(burned, 0);
    }

    function test_PumpedPriceIsNotBought() public {
        for (uint256 i; i < 2; ++i) {
            address tk = _launchBurn(address(wokb), i == 0, 0);
            CoinBurner b = CoinBurner(payable(burners.create(tk)));
            _trade(tk, address(wokb), 5 ether);
            uint256 s = vm.snapshotState();
            _swap(trader, address(wokb), tk, 20 ether);
            vm.expectRevert(ICoinBurner.PriceTooHigh.selector);
            b.burn();
            // Holding the price for a minute, or across the last block, does not help.
            _skip(60);
            vm.expectRevert(ICoinBurner.PriceTooHigh.selector);
            b.burn();
            // Once the average has caught up, the fees are spent.
            _skip(31 minutes);
            b.burn();
            vm.revertToState(s);
            now_ = block.timestamp;
        }
    }

    function test_LargeBudgetStaysWithinTheRangeAndKeepsTheRest() public {
        for (uint256 i; i < 2; ++i) {
            address tk = _launchBurn(address(wokb), i == 0, 0);
            CoinBurner b = CoinBurner(payable(burners.create(tk)));
            _trade(tk, address(wokb), 5 ether);
            vm.deal(address(b), 1_000 ether);
            uint256 before = _spot(tk);
            (uint256 spent,) = b.burn();
            assertLt(spent, 1_000 ether);
            assertLe(_spot(tk), before * 10_195 / 10_000);
            assertGt(b.pending(), 900 ether);
        }
    }

    /// Buying before a burn and selling after it, in one block, loses money at every size.
    function testFuzz_SandwichNeverPays(uint256 size, bool token0, uint96 gift) public {
        size = bound(size, 0.0001 ether, 50 ether);
        address tk = _launchBurn(address(wokb), token0, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        _trade(tk, address(wokb), 5 ether);
        vm.deal(address(b), bound(gift, 0.01 ether, 1_000 ether));
        address bad = address(0xBAD);
        wokb.transfer(bad, 50 ether);
        uint256 got = _swap(bad, address(wokb), tk, size);
        try b.burn() {} catch {}
        _swap(bad, tk, address(wokb), got);
        assertLt(wokb.balanceOf(bad), 50 ether);
    }

    function test_OnlyItsOwnCoin() public {
        address tk = _launchBurn(address(wokb), true, 0);
        address plain = _launch(address(wokb), false, true, 0);
        address div = _launch(address(wokb), true, true, 0);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.create(plain);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.create(div);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.create(address(0x1234));

        // Someone else's coin that names this burner only donates to it.
        address to = burners.burnerFor(tk);
        address other = address(0x07E4);
        vm.deal(other, 1 ether);
        vm.prank(other);
        (address spam,,) = factory.launchQuoted{value: 0.01 ether}("S", "S", "u", to, 0, 0, 0, address(wokb), 0, 0);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.create(spam);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.createMoved(spam, "S", "S", 0, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        assertEq(b.coin(), tk);
        vm.expectRevert();
        burners.create(tk);
    }

    function test_VerifyScriptAcceptsOnlyThisCode() public {
        VerifyCoinBurner v = new VerifyCoinBurner();
        v.check(address(burners), address(factory));
        bytes memory code = address(burners).code;
        code[code.length / 2] ^= 0x01;
        vm.etch(address(0xF00D), code);
        vm.expectRevert();
        v.check(address(0xF00D), address(factory));
        bytes memory inner = burners.implementation().code;
        inner[inner.length / 2] ^= 0x01;
        vm.etch(burners.implementation(), inner);
        vm.expectRevert(bytes("CoinBurner code"));
        v.check(address(burners), address(factory));
    }

    function test_InitializeIsClosed() public {
        address tk = _launchBurn(address(wokb), true, 0);
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        vm.expectRevert(ICoinBurner.OnlyFactory.selector);
        b.initialize(address(1));
        vm.prank(address(burners));
        vm.expectRevert(ICoinBurner.AlreadyBound.selector);
        b.initialize(address(1));
        CoinBurner impl = CoinBurner(payable(burners.implementation()));
        vm.expectRevert(ICoinBurner.OnlyFactory.selector);
        impl.initialize(tk);
        vm.expectRevert(ICoinBurner.NotBound.selector);
        impl.burn();
        assertEq(impl.pending(), 0);
    }

    /// The creator prepares two launches at once, so the second coin gets another address than its launch expected.
    function test_MovedLaunchIsRecovered() public {
        bytes32 salt = bytes32(uint256(77));
        address expected = factory.predictToken(creator, "M", "M", salt);
        address to = burners.burnerFor(expected);
        vm.startPrank(creator);
        factory.launch{value: 0.01 ether}("X", "X", "u", address(0), 0, 0, 0);
        (address tk,,) = factory.launch{value: 0.01 ether}("M", "M", "u", to, 0, salt, 0);
        vm.stopPrank();
        assertTrue(tk != expected);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.create(tk);
        vm.expectRevert(CoinBurnerFactory.NotABurnerCoin.selector);
        burners.createMoved(tk, "M", "M", salt, 1);
        CoinBurner b = CoinBurner(payable(burners.createMoved(tk, "M", "M", salt, 0)));
        assertEq(address(b), to);
        assertEq(b.coin(), tk);
        _trade(tk, address(wokb), 5 ether);
        (, uint256 burned) = burners.burn(tk);
        assertGt(burned, 0);
    }

    function test_MovedLaunchWaitsWhileTheAddressIsPossible() public {
        bytes32 salt = bytes32(uint256(78));
        // Prepared for the launch after next, but sent now.
        uint256 later = factory.creatorNonce(creator) + 1;
        address expected =
            factory.tokenDeployer().predict("L", "L", keccak256(abi.encode(creator, salt, later)));
        address to = burners.burnerFor(expected);
        vm.prank(creator);
        (address tk,,) = factory.launch{value: 0.01 ether}("L", "L", "u", to, 0, bytes32(uint256(5)), 0);
        vm.expectRevert(CoinBurnerFactory.StillPossible.selector);
        burners.createMoved(tk, "L", "L", salt, later);
        // The expected coin launches after all: the burner is its own from then on.
        vm.prank(creator);
        (address real,,) = factory.launch{value: 0.01 ether}("L", "L", "u", to, 0, salt, 0);
        assertEq(real, expected);
        vm.expectRevert(CoinBurnerFactory.StillPossible.selector);
        burners.createMoved(tk, "L", "L", salt, later);
        assertEq(CoinBurner(payable(burners.create(real))).coin(), real);
    }

    /// Whoever calls and whenever, everything the burner spends turns into burned coins.
    function testFuzz_ManyRounds(uint256 seed) public {
        address q = seed % 3 == 0 ? address(wokb) : seed % 3 == 1 ? address(usd) : address(btc);
        address tk = _launchBurn(q, seed % 2 == 0, uint16(seed % 501));
        CoinBurner b = CoinBurner(payable(burners.create(tk)));
        uint256 spentSum;
        uint256 burnedSum;
        for (uint256 i; i < 6; ++i) {
            seed = uint256(keccak256(abi.encode(seed)));
            _trade(tk, q, _amount(q) / (1 + seed % 50) + 1);
            if (seed % 4 == 0) _skip(seed % 1 hours);
            try b.burn() returns (uint256 s, uint256 x) {
                spentSum += s;
                burnedSum += x;
            } catch {}
        }
        assertEq(b.totalSpent(), spentSum);
        assertEq(b.totalBurned(), burnedSum);
        assertEq(IERC20(tk).balanceOf(DEAD), burnedSum);
        assertEq(IERC20(tk).balanceOf(address(b)), 0);
        assertGt(burnedSum, 0);
    }
}
