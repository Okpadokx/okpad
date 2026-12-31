// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Script.sol";
import {CoinBurner} from "../src/addons/CoinBurner.sol";
import {CoinBurnerFactory} from "../src/addons/CoinBurnerFactory.sol";
import {CoinBurnerManifest} from "./DeployCoinBurner.s.sol";

/// @title VerifyCoinBurner
/// @notice Read-only check of a deployed CoinBurnerFactory and its implementation: both are byte for byte what this
///         source compiles to, for the launch factory in the manifest.
/// @dev Run WITHOUT --broadcast:
///      COIN_BURNER_FACTORY=0x... forge script script/VerifyCoinBurner.s.sol --rpc-url https://rpc.xlayer.tech
contract VerifyCoinBurner is CoinBurnerManifest {
    function run() external {
        require(block.chainid == 196, "VerifyCoinBurner: expected X Layer Mainnet 196");
        check(vm.envAddress("COIN_BURNER_FACTORY"), _launchFactory());
        console2.log("VerifyCoinBurner passed");
    }

    function check(address burners, address launchFactory) public {
        require(burners.code.length != 0, "no code at COIN_BURNER_FACTORY");
        address implementation = CoinBurnerFactory(burners).implementation();
        // Built here, in memory only, as if by the deployed factory: each contract names the other one.
        vm.prank(burners);
        CoinBurner built = new CoinBurner(launchFactory);
        require(implementation.codehash == address(built).codehash, "CoinBurner code");
        CoinBurnerFactory other = new CoinBurnerFactory(launchFactory);
        bytes memory code = burners.code;
        require(
            keccak256(code) == keccak256(_replace(address(other).code, other.implementation(), implementation)),
            "CoinBurnerFactory code"
        );
        console2.log("CoinBurnerFactory", burners);
        console2.logBytes32(burners.codehash);
        console2.log("CoinBurner implementation", implementation);
        console2.logBytes32(implementation.codehash);
    }

    /// @dev `code` with every place that holds the address `from` changed to `to`.
    function _replace(bytes memory code, address from, address to) internal pure returns (bytes memory) {
        for (uint256 i; i + 20 <= code.length; ++i) {
            bytes32 word;
            assembly {
                word := mload(add(add(code, 0x20), i))
            }
            if (address(bytes20(word)) != from) continue;
            for (uint256 j; j < 20; ++j) {
                code[i + j] = bytes20(to)[j];
            }
        }
        return code;
    }
}
