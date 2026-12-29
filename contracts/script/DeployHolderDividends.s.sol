// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

/// @notice Deploy HolderDividendFactory wired to the live OKPad V1 FeeRouter and DirectLaunchFactory.
contract DeployHolderDividends is Script {
    address internal constant XLAYER_FEE_ROUTER = 0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8;
    address internal constant XLAYER_LAUNCH_FACTORY = 0xB168b75fb978f0133A414F75a351142eF78Af874;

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
