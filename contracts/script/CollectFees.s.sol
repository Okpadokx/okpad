// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LpLocker} from "../src/LpLocker.sol";

/// @notice Collect accrued LP fees for one launched token through LpLocker.
/// @dev Collection is permissionless. Set TOKEN to the launched token address.
///      Simulate:
///        TOKEN=0x... forge script script/CollectFees.s.sol --rpc-url https://rpc.xlayer.tech
///      Broadcast only when a signer is supplied by the operator:
///        TOKEN=0x... forge script script/CollectFees.s.sol --rpc-url https://rpc.xlayer.tech --broadcast
contract CollectFees is Script {
    /// @dev LpLocker of the current suite. Set LP_LOCKER in the environment for a token launched on an older suite.
    string internal constant MANIFEST = "../deployments/xlayer-196.json";

    function run() external {
        require(block.chainid == 196, "CollectFees: expected X Layer Mainnet 196");
        address token = vm.envAddress("TOKEN");
        require(token != address(0), "CollectFees: TOKEN is zero");

        LpLocker locker = LpLocker(
            payable(vm.envOr("LP_LOCKER", vm.parseJsonAddress(vm.readFile(MANIFEST), ".contracts.LpLocker")))
        );
        uint256 tokenId = locker.positionOf(token);
        require(tokenId != 0, "CollectFees: token has no locked position");

        console2.log("token", token);
        console2.log("positionId", tokenId);
        console2.log("pendingTokenFees", locker.pendingTokenFees(token));

        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));
        if (pk == 0) {
            console2.log("simulation only: PRIVATE_KEY unset, no broadcast");
            return;
        }

        vm.startBroadcast(pk);
        uint256 routed = locker.collectFeesForToken(token);
        vm.stopBroadcast();
        console2.log("routed", routed);
    }
}
