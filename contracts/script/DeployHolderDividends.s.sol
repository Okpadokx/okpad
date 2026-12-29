// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

/// @notice Deploy HolderDividendFactory wired to the live OKPad V1 FeeRouter and DirectLaunchFactory.
contract DeployHolderDividends is Script {
    address internal constant XLAYER_FEE_ROUTER = 0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87;
    address internal constant XLAYER_LAUNCH_FACTORY = 0x6312F9f362d13fc18b1CD38ADECf451175b55b74;

    function run() external returns (HolderDividendFactory factory) {
        address feeRouter = vm.envOr("OKPAD_FEE_ROUTER", XLAYER_FEE_ROUTER);
        address launchFactory = vm.envOr("OKPAD_LAUNCH_FACTORY", XLAYER_LAUNCH_FACTORY);

        vm.startBroadcast();
        factory = new HolderDividendFactory(feeRouter, launchFactory);
        vm.stopBroadcast();

        console2.log("HolderDividendFactory:", address(factory));
        console2.log("HolderDividendPool impl:", factory.poolImplementation());
        console2.log("Wired FeeRouter:", feeRouter);
        console2.log("Wired DirectLaunchFactory:", launchFactory);
    }
}
