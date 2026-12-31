// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BurnMapCommand} from "../../src/addons/BurnMapCommand.sol";
import {IBurnMapCommand} from "../../src/addons/IBurnMapCommand.sol";
import {BurnMapBase} from "./BurnMapBase.sol";

/// Stands in for the ML-DSA-65 precompile, which local chains do not have. It answers 1 only for inputs it was told
/// about, which are the ones the ML-DSA library accepted when the fixtures were written, and 0 for all others.
contract VerifierStandIn {
    mapping(bytes32 => bool) public known;

    function trust(bytes32 inputHash) external {
        known[inputHash] = true;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        require(input.length == 1952 + 3309 + 32, "stand-in: input length");
        return abi.encode(known[keccak256(input)] ? uint256(1) : uint256(0));
    }
}

/// BurnMapCommand on the real V1.5 and V1.6 contracts, with orders signed by a real ML-DSA-65 library.
abstract contract BurnMapCommandBase is BurnMapBase {
    address internal constant DEPLOYER = 0x00000000000000000000000000000000000c0dE1;
    address internal constant VERIFIER = 0x786C617965720000000000000000000000000100;
    uint128 internal constant LIMIT = 0.05 ether;

    struct Order {
        string key;
        bool valid;
        uint256 chainId;
        address by;
        uint256 id;
        uint16 tile;
        uint256 spend;
        uint256 minCoinsOut;
        uint64 nonce;
        uint256 deadline;
        bytes32 digest;
        bytes signature;
    }

    BurnMapCommand internal command;
    string internal json;
    bytes internal keyA;
    bytes internal keyB;
    address internal coin;
    address internal submitter = address(0x5B);

    function setUp() public virtual override {
        super.setUp();
        vm.chainId(196);
        vm.prank(DEPLOYER);
        command = new BurnMapCommand(map);
        json = vm.readFile("test/fixtures/burn-map/orders.json");
        keyA = vm.parseJsonBytes(json, ".keyA");
        keyB = vm.parseJsonBytes(json, ".keyB");
        vm.etch(VERIFIER, address(new VerifierStandIn()).code);
        string[12] memory names = [
            "first",
            "firstSignedAgain",
            "second",
            "chestTwo",
            "signedByOther",
            "afterChange",
            "otherChain",
            "otherContract",
            "withContext",
            "large",
            "tooManyCoins",
            "belowPrice"
        ];
        for (uint256 i; i < names.length; ++i) {
            Order memory o = _order(names[i]);
            if (o.valid) _trust(_key(o), o.signature, o.digest);
        }
        coin = _okbCoin(factory, 0, true);
    }

    function _trust(bytes memory key, bytes memory signature, bytes32 digest) internal {
        VerifierStandIn(VERIFIER).trust(keccak256(bytes.concat(key, signature, digest)));
    }

    function _order(string memory name) internal view returns (Order memory o) {
        string memory p = string.concat(".orders.", name);
        o.key = vm.parseJsonString(json, string.concat(p, ".key"));
        o.valid = vm.parseJsonBool(json, string.concat(p, ".valid"));
        o.chainId = vm.parseJsonUint(json, string.concat(p, ".chainId"));
        o.by = vm.parseJsonAddress(json, string.concat(p, ".contract"));
        o.id = vm.parseJsonUint(json, string.concat(p, ".id"));
        o.tile = uint16(vm.parseJsonUint(json, string.concat(p, ".tile")));
        o.spend = vm.parseJsonUint(json, string.concat(p, ".spend"));
        o.minCoinsOut = vm.parseJsonUint(json, string.concat(p, ".minCoinsOut"));
        o.nonce = uint64(vm.parseJsonUint(json, string.concat(p, ".nonce")));
        o.deadline = vm.parseJsonUint(json, string.concat(p, ".deadline"));
        o.digest = vm.parseJsonBytes32(json, string.concat(p, ".digest"));
        o.signature = vm.parseJsonBytes(json, string.concat(p, ".signature"));
    }

    function _key(Order memory o) internal view returns (bytes memory) {
        return keccak256(bytes(o.key)) == keccak256("A") ? keyA : keyB;
    }

    function _open(address who, address c, uint128 limit, uint256 value) internal returns (uint256) {
        vm.prank(who);
        return command.open{value: value}(c, keyA, limit);
    }

    function _execute(Order memory o) internal returns (uint256) {
        return _execute(o, _key(o));
    }

    function _execute(Order memory o, bytes memory key) internal returns (uint256) {
        vm.prank(submitter);
        return command.execute(o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, key, o.signature);
    }

    function _refused(Order memory o, bytes4 why) internal {
        _refused(o, _key(o), why);
    }

    /// The order fails for the given reason and changes nothing.
    function _refused(Order memory o, bytes memory key, bytes4 why) internal {
        bytes32 before = keccak256(abi.encode(command.chest(o.id)));
        uint256 held = address(command).balance;
        vm.prank(submitter);
        vm.expectRevert(why);
        command.execute(o.id, o.tile, o.spend, o.minCoinsOut, o.deadline, key, o.signature);
        assertEq(keccak256(abi.encode(command.chest(o.id))), before, "chest changed");
        assertEq(address(command).balance, held, "OKB moved");
    }

    function _chest(uint256 id) internal view returns (IBurnMapCommand.Chest memory) {
        return command.chest(id);
    }
}
