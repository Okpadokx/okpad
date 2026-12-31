// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {BurnMap} from "../src/addons/BurnMap.sol";
import {BurnMapCommand} from "../src/addons/BurnMapCommand.sol";
import {IBurnMap, IMapFactory} from "../src/addons/IBurnMap.sol";

/// @notice Reads the V1.6 and V1.5 factories and tax routers from the deployment manifests.
abstract contract BurnMapManifests is Script {
    function _suites() internal view returns (IBurnMap.Suite[] memory s) {
        string memory v16 = vm.readFile(vm.envOr("MANIFEST_V16", string("../deployments/xlayer-196-v1-6.json")));
        string memory v15 = vm.readFile(vm.envOr("MANIFEST_V15", string("../deployments/xlayer-196.json")));
        require(vm.parseJsonUint(v16, ".chainId") == 196 && vm.parseJsonUint(v15, ".chainId") == 196, "manifest chain");
        // After the site moves to V1.6, the V1.5 addresses sit under previousV1_5.
        string memory at = vm.keyExistsJson(v15, ".previousV1_5") ? ".previousV1_5.contracts" : ".contracts";
        s = new IBurnMap.Suite[](2);
        s[0] = IBurnMap.Suite(
            vm.parseJsonAddress(v16, ".contracts.DirectLaunchFactory"), vm.parseJsonAddress(v16, ".contracts.TaxRouter")
        );
        s[1] = IBurnMap.Suite(
            vm.parseJsonAddress(v15, string.concat(at, ".DirectLaunchFactory")),
            vm.parseJsonAddress(v15, string.concat(at, ".TaxRouter"))
        );
    }
}

/// @notice Deploys BurnMap and BurnMapCommand on X Layer Mainnet (chain ID 196). Two transactions, no owner, nothing to
///         configure afterwards.
/// @dev Simulation only unless `--broadcast` is given. Use scripts/burn-map/deploy-burn-map.mjs, which adds the checks
///      around it. All addresses come from the deployment manifests and the live factories. Any funded wallet can deploy,
///      and it gets no rights.
contract DeployBurnMap is BurnMapManifests {
    function run() external returns (BurnMap map, BurnMapCommand command) {
        require(block.chainid == 196, "DeployBurnMap: expected X Layer Mainnet 196");
        IBurnMap.Suite[] memory suites = _suites();
        IMapFactory current = IMapFactory(suites[0].factory);
        address wokb = current.wokb();
        address swapRouter = current.swapRouter();

        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));
        if (pk == 0) vm.startBroadcast();
        else vm.startBroadcast(pk);
        map = new BurnMap(suites, wokb, swapRouter);
        command = new BurnMapCommand(map);
        vm.stopBroadcast();

        console2.log("BurnMap", address(map));
        console2.log("BurnMapCommand", address(command));
        console2.log("V1.6 factory", suites[0].factory);
        console2.log("V1.6 tax router", suites[0].taxRouter);
        console2.log("V1.5 factory", suites[1].factory);
        console2.log("V1.5 tax router", suites[1].taxRouter);
        console2.log("WOKB", wokb);
        console2.log("SwapRouter02", swapRouter);
    }
}
