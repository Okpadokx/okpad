// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Script.sol";
import {BurnMap} from "../src/addons/BurnMap.sol";
import {BurnMapCommand} from "../src/addons/BurnMapCommand.sol";
import {IBurnMap, IMapFactory} from "../src/addons/IBurnMap.sol";
import {BurnMapManifests} from "./DeployBurnMap.s.sol";

/// @title VerifyBurnMap
/// @notice Read-only check of a deployed BurnMap and BurnMapCommand: their wiring, and that their code is byte for byte
///         what this source compiles to.
/// @dev Run WITHOUT --broadcast:
///      BURN_MAP=0x... BURN_MAP_COMMAND=0x... forge script script/VerifyBurnMap.s.sol --rpc-url https://rpc.xlayer.tech
contract VerifyBurnMap is BurnMapManifests {
    function run() external {
        require(block.chainid == 196, "VerifyBurnMap: expected X Layer Mainnet 196");
        check(vm.envAddress("BURN_MAP"), vm.envAddress("BURN_MAP_COMMAND"), _suites());
        console2.log("VerifyBurnMap passed");
    }

    function check(address map, address command, IBurnMap.Suite[] memory expected) public {
        require(map.code.length != 0, "no code at BURN_MAP");
        require(command.code.length != 0, "no code at BURN_MAP_COMMAND");
        IMapFactory current = IMapFactory(expected[0].factory);
        // Built here, in memory only. Neither contract stores its own address, so the code must be identical.
        BurnMap builtMap = new BurnMap(expected, current.wokb(), current.swapRouter());
        require(map.codehash == address(builtMap).codehash, "BurnMap code");
        require(command.codehash == address(new BurnMapCommand(BurnMap(map))).codehash, "BurnMapCommand code");
        require(
            keccak256(abi.encode(BurnMap(map).suites())) == keccak256(abi.encode(expected)), "factories or tax routers"
        );
        console2.log("BurnMap", map);
        console2.logBytes32(map.codehash);
        console2.log("BurnMapCommand", command);
        console2.logBytes32(command.codehash);
        console2.log("chests opened", BurnMapCommand(command).chestCount());
    }
}
