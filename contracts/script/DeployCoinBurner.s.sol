// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CoinBurner} from "../src/addons/CoinBurner.sol";
import {CoinBurnerFactory} from "../src/addons/CoinBurnerFactory.sol";

/// @notice Reads the V1.6 launch factory from the deployment manifest.
abstract contract CoinBurnerManifest is Script {
    function _launchFactory() internal view returns (address) {
        string memory v16 = vm.readFile(vm.envOr("MANIFEST_V16", string("../deployments/xlayer-196-v1-6.json")));
        require(vm.parseJsonUint(v16, ".chainId") == 196, "manifest chain");
        return vm.parseJsonAddress(v16, ".contracts.DirectLaunchFactory");
    }
}

/// @notice Deploys CoinBurnerFactory, which deploys the CoinBurner implementation, on X Layer Mainnet (chain ID 196).
///         One transaction, no owner, nothing to configure afterwards.
/// @dev Simulation only unless `--broadcast` is given. Use scripts/burn-map/deploy-burn-map.mjs --contracts coin-burner,
///      which adds the checks around it. Any funded wallet can deploy, and it gets no rights.
contract DeployCoinBurner is CoinBurnerManifest {
    function run() external returns (CoinBurnerFactory burners) {
        require(block.chainid == 196, "DeployCoinBurner: expected X Layer Mainnet 196");
        address launchFactory = _launchFactory();

        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));
        if (pk == 0) vm.startBroadcast();
        else vm.startBroadcast(pk);
        burners = new CoinBurnerFactory(launchFactory);
        vm.stopBroadcast();

        CoinBurner implementation = CoinBurner(payable(burners.implementation()));
        console2.log("CoinBurnerFactory", address(burners));
        console2.log("CoinBurner implementation", address(implementation));
        console2.log("Launch factory", launchFactory);
        console2.log("FeeRouter", address(implementation.feeRouter()));
        console2.log("LpLocker", address(implementation.lpLocker()));
        console2.log("WOKB", implementation.wokb());
        console2.log("SwapRouter02", address(implementation.swapRouter()));
    }
}
