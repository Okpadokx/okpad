// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

/// @notice Deploys HolderDividendFactory and wires it onto an existing DirectLaunchFactory if desired.
contract DeployHolderDividends is Script {
    function run() external returns (HolderDividendFactory factory) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(pk);
        address feeRouter = vm.envAddress("FEE_ROUTER");
        address launchFactory = vm.envAddress("LAUNCH_FACTORY");
        address lpLocker = vm.envAddress("LP_LOCKER");
        address swapRouter = vm.envAddress("SWAP_ROUTER");
        address positionManager = vm.envAddress("POSITION_MANAGER");
        address v3Factory = vm.envAddress("V3_FACTORY");
        address wokb = vm.envAddress("WOKB");
        address taxRouter = vm.envOr("TAX_ROUTER", address(0));

        vm.startBroadcast(pk);
        factory = new HolderDividendFactory(
            owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb
        );
        if (taxRouter != address(0)) {
            factory.setTaxRouter(taxRouter);
        }
        vm.stopBroadcast();

        console2.log("HolderDividendFactory", address(factory));
        console2.log("HolderDividendPoolImplementation", factory.poolImplementation());
        console2.log("feeRouter", feeRouter);
        console2.log("launchFactory", launchFactory);
        console2.log("lpLocker", lpLocker);
        console2.log("taxRouter", factory.taxRouter());
    }
}
