// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

/// @notice Deploy HolderDividendFactory wired to the live OKPad V1 FeeRouter and DirectLaunchFactory.
contract DeployHolderDividends is Script {
    address internal constant XLAYER_FEE_ROUTER = 0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2;
    address internal constant XLAYER_LAUNCH_FACTORY = 0x7cB17386c57036759610B8F663fDA51EBECC886c;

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
