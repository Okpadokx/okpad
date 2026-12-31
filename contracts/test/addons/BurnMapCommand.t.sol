// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BurnMap} from "../../src/addons/BurnMap.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {BurnMapCommand} from "../../src/addons/BurnMapCommand.sol";
import {IBurnMapCommand} from "../../src/addons/IBurnMapCommand.sol";
import {BurnMapCommandBase, VerifierStandIn} from "./BurnMapCommandBase.sol";

/// Answers every call the same way, or fails.
contract FixedAnswer {
    bytes internal answer;
    bool internal fail;

    function set(bytes calldata a, bool f) external {
        (answer, fail) = (a, f);
    }

    fallback(bytes calldata) external returns (bytes memory) {
        require(!fail, "no");
        return answer;
    }
}

/// An opener that calls back when it is paid.
contract ReentrantOpener {
    BurnMapCommand internal command;
    bytes internal callback;
    bool internal refuse;
    bytes public lastError;

    function open(BurnMapCommand c, address coin, bytes calldata key) external payable returns (uint256) {
        command = c;
        return c.open{value: msg.value}(coin, key, 1 ether);
    }

    function withdraw(uint256 id, uint256 amount, bytes calldata callback_, bool refuse_) external {
        (callback, refuse) = (callback_, refuse_);
        command.withdraw(id, amount);
    }

    receive() external payable {
        require(!refuse, "no thanks");
        if (callback.length == 0) return;
        (bool ok, bytes memory e) = address(command).call(callback);
        require(!ok, "got in");
        lastError = e;
    }
}

contract BurnMapCommandTest is BurnMapCommandBase {
    // ── Chests ──

    function test_open_fund_withdraw() public {
        vm.expectEmit(address(command));
        emit IBurnMapCommand.ChestOpened(1, coin, alice, keccak256(keyA));
        assertEq(_open(alice, coin, LIMIT, 1 ether), 1);
        vm.expectEmit(address(command));
        emit IBurnMapCommand.ChestFunded(1, bob, 2 ether);
        vm.prank(bob);
        command.fund{value: 2 ether}(1);
        IBurnMapCommand.Chest memory c = _chest(1);
        assertEq(c.coin, coin);
        assertEq(c.opener, alice);
        assertEq(c.balance, 3 ether);
        assertEq(c.maxPerTile, LIMIT);
        assertEq(c.nonce, 0);
        assertEq(c.keyHash, keccak256(keyA));

        uint256 before = alice.balance;
        vm.prank(bob);
        vm.expectRevert(IBurnMapCommand.OnlyOpener.selector);
        command.withdraw(1, 1);
        vm.startPrank(alice);
        vm.expectRevert(IBurnMapCommand.NotEnoughOkb.selector);
        command.withdraw(1, 3 ether + 1);
        vm.expectRevert(IBurnMapCommand.ZeroAmount.selector);
        command.withdraw(1, 0);
        command.withdraw(1, 3 ether);
        vm.stopPrank();
        assertEq(alice.balance - before, 3 ether);
        assertEq(address(command).balance, 0);
    }

    function test_open_refusals() public {
        address usdCoin = _launch(address(usd), false, true, 0);
        vm.startPrank(alice);
        vm.expectRevert(IBurnMapCommand.UnsupportedCoin.selector);
        command.open(usdCoin, keyA, LIMIT);
        vm.expectRevert(IBurnMapCommand.UnsupportedCoin.selector);
        command.open(address(wokb), keyA, LIMIT);
        vm.expectRevert(IBurnMapCommand.BadKeyLength.selector);
        command.open(coin, "", LIMIT);
        vm.expectRevert(IBurnMapCommand.BadKeyLength.selector);
        command.open(coin, bytes.concat(keyA, hex"00"), LIMIT);
        vm.expectRevert(IBurnMapCommand.UnknownChest.selector);
        command.fund{value: 1}(1);
        vm.expectRevert(IBurnMapCommand.UnknownChest.selector);
        command.withdraw(1, 1);
        vm.expectRevert(IBurnMapCommand.UnknownChest.selector);
        command.setCommander(1, keyA, LIMIT);
        command.open(coin, keyA, LIMIT);
        vm.expectRevert(IBurnMapCommand.ZeroAmount.selector);
        command.fund(1);
        (bool ok,) = address(command).call{value: 1}("");
        assertFalse(ok, "plain OKB is refused");
        vm.stopPrank();
        vm.expectRevert();
        new BurnMapCommand(BurnMap(address(factory)));
    }

    function test_pages() public {
        for (uint256 i; i < 5; ++i) {
            _open(alice, coin, LIMIT, 0);
        }
        assertEq(command.chestCount(), 5);
        assertEq(command.chestCountOf(coin), 5);
        assertEq(command.chestsOf(coin).length, 5);
        uint256[] memory page = command.chestPage(coin, 3, 10);
        assertEq(page.length, 2);
        assertEq(page[0], 4);
        assertEq(page[1], 5);
        assertEq(command.chestPage(coin, 1, 2)[1], 3);
        assertEq(command.chestPage(coin, 5, 1).length, 0);
        assertEq(command.chestPage(coin, type(uint256).max, type(uint256).max).length, 0);
        assertEq(command.chestPage(coin, 0, type(uint256).max).length, 5);
    }

    // ── Orders ──

    /// The fixtures encode the order on their own. Both encodings must agree, on every field.
    function test_orderHash_matchesTheSignersEncoding() public {
        string[8] memory names =
            ["first", "second", "chestTwo", "afterChange", "large", "tooManyCoins", "belowPrice", "otherChain"];
        for (uint256 i; i < names.length; ++i) {
            Order memory o = _order(names[i]);
            vm.chainId(o.chainId);
            assertEq(command.orderHash(o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline), o.digest, names[i]);
        }
        assertEq(_order("first").by, address(command), "the fixtures are for this address");
    }

    function _runFirst(address c) internal {
        coin = c;
        _open(alice, c, LIMIT, 1 ether);
        Order memory o = _order("first");
        uint256 before = submitter.balance;
        uint256 dead = _dead(c);
        uint256 burned = _execute(o);
        assertEq(_dead(c) - dead, burned);
        assertGt(burned, 0);
        assertEq(submitter.balance, before, "the submitter pays only gas");
        assertEq(_tile(7).coin, c);
        assertEq(_tile(7).by, address(command));
        assertEq(_tile(7).paid, o.spend);
        assertEq(_chest(1).balance, 1 ether - o.spend);
        assertEq(_chest(1).nonce, 1);
        assertEq(address(command).balance, 1 ether - o.spend);
        assertEq(IERC20(c).balanceOf(address(command)), 0);
        _assertEmpty(c);
    }

    function test_execute_v16() public {
        _runFirst(coin);
    }

    function test_execute_v16_maxTax() public {
        _runFirst(_okbCoin(factory, 500, false));
    }

    function test_execute_v15_maxTax() public {
        _runFirst(_okbCoin(factory15, 500, true));
    }

    function test_execute_emits_andCountsUp() public {
        _open(alice, coin, LIMIT, 1 ether);
        vm.expectEmit(true, true, true, false, address(command));
        emit IBurnMapCommand.OrderExecuted(1, 7, submitter, 0, 0.01 ether, 0);
        _execute(_order("first"));
        _execute(_order("second"));
        assertEq(_chest(1).nonce, 2);
        assertEq(map.statsOf(coin).tiles, 2);
    }

    // ── Replay ──

    function test_attack_replay() public {
        _open(alice, coin, LIMIT, 1 ether);
        _execute(_order("first"));
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
        // A second valid signature of the same order is still the same order.
        assertTrue(_order("firstSignedAgain").valid);
        _refused(_order("firstSignedAgain"), IBurnMapCommand.BadSignature.selector);
    }

    function test_secondSignatureOfAnOrder_worksOnce() public {
        _open(alice, coin, LIMIT, 1 ether);
        _execute(_order("firstSignedAgain"));
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
    }

    function test_attack_ordersRunInOrder() public {
        _open(alice, coin, LIMIT, 1 ether);
        _refused(_order("second"), IBurnMapCommand.BadSignature.selector);
    }

    function test_attack_crossChest_sameKey_otherCoin() public {
        address other = _okbCoin(factory, 0, true);
        _open(alice, coin, LIMIT, 1 ether);
        _open(bob, other, LIMIT, 1 ether);
        Order memory o = _order("first");
        o.id = 2;
        _refused(o, IBurnMapCommand.BadSignature.selector);
        o = _order("chestTwo");
        o.id = 1;
        _refused(o, IBurnMapCommand.BadSignature.selector);
        _execute(_order("chestTwo"));
        assertEq(_tile(7).coin, other, "a chest only ever plays its own coin");
        assertEq(map.statsOf(coin).captures, 0);
        assertEq(_chest(1).balance, 1 ether);
    }

    function test_attack_crossChain() public {
        _open(alice, coin, LIMIT, 1 ether);
        assertTrue(_order("otherChain").valid);
        _refused(_order("otherChain"), IBurnMapCommand.BadSignature.selector);
        vm.chainId(1952);
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
    }

    function test_attack_otherContract() public {
        _open(alice, coin, LIMIT, 1 ether);
        assertTrue(_order("otherContract").valid);
        _refused(_order("otherContract"), IBurnMapCommand.BadSignature.selector);
        BurnMapCommand twin = new BurnMapCommand(map);
        vm.prank(alice);
        twin.open{value: 1 ether}(coin, keyA, LIMIT);
        Order memory o = _order("first");
        vm.expectRevert(IBurnMapCommand.BadSignature.selector);
        twin.execute(o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, keyA, o.signature);
    }

    // ── Keys and signatures ──

    function test_attack_wrongKey() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("signedByOther");
        assertTrue(o.valid);
        _refused(o, keyB, IBurnMapCommand.WrongKey.selector);
        _refused(o, keyA, IBurnMapCommand.BadSignature.selector);
        _refused(_order("withContext"), IBurnMapCommand.BadSignature.selector);
    }

    function testFuzz_attack_changedFields(uint8 field, uint256 by) public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        field = field % 4;
        if (field == 0) o.tile = uint16(bound(by, 0, 99));
        else if (field == 1) o.spend = bound(by, 0, LIMIT);
        else if (field == 2) o.minCoinsOut = by;
        else o.deadline = bound(by, block.timestamp, type(uint256).max);
        vm.assume(keccak256(abi.encode(o)) != keccak256(abi.encode(_order("first"))));
        _refused(o, IBurnMapCommand.BadSignature.selector);
    }

    function testFuzz_attack_flippedBit(uint256 bit, bool inKey) public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        bytes memory key = _key(o);
        bytes memory target = inKey ? key : o.signature;
        bit = bit % (target.length * 8);
        target[bit / 8] ^= bytes1(uint8(1 << (bit % 8)));
        _refused(o, key, inKey ? IBurnMapCommand.WrongKey.selector : IBurnMapCommand.BadSignature.selector);
    }

    /// Lengths are exact, so no byte can move between key, signature and message.
    function test_attack_wrongLengths() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        bytes memory signature = o.signature;
        o.signature = "";
        _refused(o, IBurnMapCommand.BadSignatureLength.selector);
        o.signature = bytes.concat(signature, hex"00");
        _refused(o, IBurnMapCommand.BadSignatureLength.selector);
        o.signature = bytes.concat(keyA, signature);
        _refused(o, "", IBurnMapCommand.BadSignatureLength.selector);
        o.signature = signature;
        _refused(o, "", IBurnMapCommand.BadKeyLength.selector);
        _refused(o, bytes.concat(keyA, hex"00"), IBurnMapCommand.BadKeyLength.selector);
    }

    /// Extra bytes behind the call data do not make a second order.
    function test_attack_trailingCallData() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        bytes memory data =
            abi.encodeCall(command.execute, (o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, keyA, o.signature));
        (bool ok,) = address(command).call(bytes.concat(data, hex"deadbeef"));
        assertTrue(ok);
        (ok,) = address(command).call(data);
        assertFalse(ok);
        assertEq(map.statsOf(coin).captures, 1);
    }

    // ── The verifier fails closed ──

    function test_attack_verifierAnswers_onlyExactOneCounts() public {
        _open(alice, coin, LIMIT, 1 ether);
        vm.etch(VERIFIER, address(new FixedAnswer()).code);
        FixedAnswer v = FixedAnswer(payable(VERIFIER));
        bytes[7] memory answers = [
            bytes(""),
            abi.encode(0),
            abi.encode(2),
            abi.encode(1, 0),
            abi.encode(1, 1),
            bytes(hex"01"),
            abi.encodePacked(bytes32(uint256(1) << 248))
        ];
        for (uint256 i; i < answers.length; ++i) {
            v.set(answers[i], false);
            _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
        }
        v.set(abi.encode(1), true);
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
        v.set(abi.encode(1), false);
        _execute(_order("first"));
    }

    /// A chain without the precompile: the call succeeds and returns nothing. No order runs, openers can leave.
    function test_attack_noPrecompile_failsClosed_andWithdrawWorks() public {
        _open(alice, coin, LIMIT, 1 ether);
        vm.etch(VERIFIER, "");
        (bool ok, bytes memory answer) = VERIFIER.staticcall("");
        assertTrue(ok && answer.length == 0);
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
        vm.prank(alice);
        command.withdraw(1, 1 ether);
        assertEq(address(command).balance, 0);
    }

    // ── Limits, deadline and changes by the opener ──

    function test_attack_spendLimit_andBalance() public {
        _open(alice, coin, 1 ether - 1, 2 ether);
        _refused(_order("large"), IBurnMapCommand.AboveSpendLimit.selector);
        vm.prank(alice);
        command.withdraw(1, 2 ether - 0.01 ether + 1);
        _refused(_order("first"), IBurnMapCommand.NotEnoughOkb.selector);
        vm.prank(bob);
        command.fund{value: 1}(1);
        _execute(_order("first"));
        assertEq(_chest(1).balance, 0);
    }

    function test_attack_oneChestCannotSpendAnothersOkb() public {
        _open(alice, coin, LIMIT, 0);
        _open(bob, coin, LIMIT, 5 ether);
        _refused(_order("first"), IBurnMapCommand.NotEnoughOkb.selector);
        vm.prank(alice);
        vm.expectRevert(IBurnMapCommand.NotEnoughOkb.selector);
        command.withdraw(1, 1);
    }

    function test_attack_deadline() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        vm.warp(o.deadline);
        uint256 snap = vm.snapshotState();
        _execute(o);
        vm.revertToState(snap);
        vm.warp(o.deadline + 1);
        _refused(o, IBurnMapCommand.OrderExpired.selector);
    }

    /// The opener always wins: withdrawing or changing the commander first makes a waiting order fail.
    function test_attack_openerMovesFirst() public {
        _open(alice, coin, LIMIT, 1 ether);
        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        command.withdraw(1, 1 ether);
        _refused(_order("first"), IBurnMapCommand.NotEnoughOkb.selector);
        vm.revertToState(snap);

        vm.prank(alice);
        command.setCommander(1, keyB, LIMIT);
        _refused(_order("first"), IBurnMapCommand.WrongKey.selector);
        _refused(_order("second"), IBurnMapCommand.WrongKey.selector);
        _execute(_order("afterChange"));
        assertEq(_chest(1).nonce, 2);
    }

    /// Setting the same key again cancels the order for the current nonce, and only that one.
    function test_setCommander_sameKey_cancelsTheCurrentOrder() public {
        _open(alice, coin, LIMIT, 1 ether);
        vm.prank(bob);
        vm.expectRevert(IBurnMapCommand.OnlyOpener.selector);
        command.setCommander(1, keyB, LIMIT);
        vm.startPrank(alice);
        vm.expectRevert(IBurnMapCommand.BadKeyLength.selector);
        command.setCommander(1, "", LIMIT);
        vm.expectEmit(address(command));
        emit IBurnMapCommand.CommanderChanged(1, keccak256(keyA), 1 ether);
        command.setCommander(1, keyA, 1 ether);
        vm.stopPrank();
        _refused(_order("first"), IBurnMapCommand.BadSignature.selector);
        _execute(_order("second"));
    }

    // ── Bad orders ──

    /// Orders the map refuses change nothing, so nobody can use them to burn a nonce or OKB.
    function test_attack_badOrdersCostOnlyTheSubmitter() public {
        _open(alice, coin, LIMIT, 1 ether);
        _refused(_order("tooManyCoins"), IBurnMap.TooFewCoins.selector);
        _refused(_order("belowPrice"), IBurnMap.PriceMoved.selector);
        uint256 snap = vm.snapshotState();
        _take(bob, 7, coin, 0.01 ether); // the price is now 0.0125 OKB, above the order's 0.01
        _refused(_order("first"), IBurnMap.PriceMoved.selector);
        vm.warp(block.timestamp + 1 days);
        _execute(_order("first"));
        vm.revertToState(snap);
        _execute(_order("first"));
    }

    // ── Reentrancy ──

    function test_attack_reentrantOpener() public {
        ReentrantOpener evil = new ReentrantOpener();
        uint256 id = evil.open{value: 1 ether}(command, coin, keyA);
        _open(alice, coin, LIMIT, 5 ether);
        Order memory o = _order("first");
        bytes[3] memory calls = [
            abi.encodeCall(command.withdraw, (id, 0.5 ether)),
            abi.encodeCall(command.execute, (id, o.tile, o.spend, o.minCoinsOut, o.deadline, keyA, o.signature)),
            abi.encodeCall(command.setCommander, (id, keyB, 0))
        ];
        for (uint256 i; i < calls.length; ++i) {
            evil.withdraw(id, 0.1 ether, calls[i], false);
            assertEq(bytes4(evil.lastError()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        }
        assertEq(address(evil).balance, 0.3 ether);
        assertEq(address(command).balance, 5.7 ether);
        vm.expectRevert(IBurnMapCommand.PaymentFailed.selector);
        evil.withdraw(id, 0.1 ether, "", true);
        assertEq(_chest(id).balance, 0.7 ether);
    }

    /// Setting an old key again makes the orders it signed for later nonces valid again.
    function test_limit_returningToAnOldKey_revivesItsLaterOrders() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        o.nonce = 2;
        o.digest = command.orderHash(o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline);
        _trust(keyA, o.signature, o.digest); // stands for an order key A signed ahead of time
        vm.prank(alice);
        command.setCommander(1, keyB, LIMIT);
        _refused(o, IBurnMapCommand.WrongKey.selector);
        vm.prank(alice);
        command.setCommander(1, keyA, LIMIT);
        _execute(o);
        assertEq(_chest(1).nonce, 3);
    }

    /// Whatever gas the submitter gives, an order runs completely or changes nothing.
    function test_attack_anyGasLimit_allOrNothing() public {
        _open(alice, coin, LIMIT, 1 ether);
        Order memory o = _order("first");
        bytes memory data = abi.encodeCall(
            command.execute, (o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, keyA, o.signature)
        );
        bytes32 before = keccak256(abi.encode(_chest(1), map.tiles(0, 100), map.statsOf(coin)));
        uint256 ran;
        uint256 failed;
        for (uint256 g = 20_000; g < 900_000; g += 10_007) {
            uint256 snap = vm.snapshotState();
            vm.prank(submitter);
            (bool ok,) = address(command).call{gas: g}(data);
            if (ok) {
                ++ran;
                assertEq(_chest(1).nonce, 1);
                assertEq(_chest(1).balance, 1 ether - o.spend);
                assertEq(_tile(o.tile).coin, coin);
                assertGe(_dead(coin), o.minCoinsOut);
            } else {
                ++failed;
                assertEq(keccak256(abi.encode(_chest(1), map.tiles(0, 100), map.statsOf(coin))), before);
                assertEq(address(command).balance, 1 ether);
            }
            vm.revertToState(snap);
        }
        assertGt(ran, 0);
        assertGt(failed, 0);
    }

    // ── Limit stated in docs/burn-map.md ──

    /// Whoever holds the commander key cannot send OKB to itself, but can hold the coin and sell into the purchase.
    function test_limit_stolenKey_canProfitByHoldingTheCoin() public {
        _open(alice, coin, 1 ether, 1 ether);
        wokb.transfer(bob, 10 ether);
        uint256 held = wokb.balanceOf(bob);
        _swap(bob, address(wokb), coin, 10 ether);
        _execute(_order("large"));
        _swap(bob, coin, address(wokb), IERC20(coin).balanceOf(bob));
        uint256 profit = wokb.balanceOf(bob) - held;
        emit log_named_decimal_uint("profit from a chest of 1 OKB", profit, 18);
        assertGt(profit, 0);
        assertLt(profit, 1 ether);
    }

    // ── Gas ──

    /// Execution gas from cold storage. The verifier's 9,006 gas is not part of it, nor is the 21,000 base and the
    /// call data (about 5,300 bytes, mostly at 16 gas each).
    function test_gas_execute() public {
        bytes memory key = keyA;
        vm.prank(alice);
        uint256 g = gasleft();
        command.open{value: 1 ether}(coin, key, LIMIT);
        emit log_named_uint("open", g - gasleft());
        Order memory o = _order("first");
        address[8] memory all =
            [address(command), address(map), coin, _pool(coin), address(router), v3f, address(wokb), address(factory)];
        for (uint256 i; i < all.length; ++i) {
            vm.cool(all[i]);
        }
        vm.prank(submitter);
        g = gasleft();
        command.execute(o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, key, o.signature);
        g -= gasleft();
        emit log_named_uint("execute, coin's first tile", g);
        assertLt(g, 700_000);
    }
}
