// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";

/// @notice Read-only inspection of the live OKPad deployment on X Layer Mainnet (196).
/// @dev Reads the addresses from deployments/xlayer-196.json. Does not broadcast. Run with:
///      forge script script/InspectFactory.s.sol --rpc-url https://rpc.xlayer.tech
contract InspectFactory is Script {
    function run() external view {
        require(block.chainid == 196, "InspectFactory: expected X Layer Mainnet 196");

        string memory json = vm.readFile("../deployments/xlayer-196.json");
        DirectLaunchFactory factory = DirectLaunchFactory(vm.parseJsonAddress(json, ".contracts.DirectLaunchFactory"));
        FeeRouter feeRouter = FeeRouter(payable(vm.parseJsonAddress(json, ".contracts.FeeRouter")));
        LpLocker locker = LpLocker(payable(vm.parseJsonAddress(json, ".contracts.LpLocker")));
        TaxRouter taxRouter = TaxRouter(payable(vm.parseJsonAddress(json, ".contracts.TaxRouter")));

        console2.log("chainId", block.chainid);
        console2.log("tokenCount", factory.tokenCount());
        console2.log("allowedQuoteCount", factory.allowedQuoteCount());
        console2.log("launchFeeOKB", factory.launchFeeOKB());
        console2.log("dividendFactory", factory.dividendFactory());
        console2.log("buybackCooldown", feeRouter.buybackCooldown());
        console2.log("buybackMaxDeviationBps", feeRouter.buybackMaxDeviationBps());
        console2.log("factoryOwner", factory.owner());
        console2.log("wiringLocked", feeRouter.wiringLocked());
        console2.log("taxRouterLocked", feeRouter.taxRouterLocked());
        console2.log("mainToken", feeRouter.mainToken());
        console2.log("mainTokenLocked", feeRouter.mainTokenLocked());
        console2.log("pendingBuybackOKB", feeRouter.pendingBuybackOKB());
        console2.log("totalFeesCollected", feeRouter.totalFeesCollected());
        console2.log("lockerFactory", address(locker.factory()));
        console2.log("lockerFactoryLocked", locker.factoryLocked());
        console2.log("taxRouterFactory", address(taxRouter.factory()));
        console2.log("creatorBps", feeRouter.CREATOR_BPS());
        console2.log("treasuryBps", feeRouter.TREASURY_BPS());
        console2.log("buybackBps", feeRouter.BUYBACK_BPS());

        uint256 n = factory.tokenCount();
        for (uint256 i = 0; i < n; i++) {
            address token = factory.tokenAt(i);
            console2.log("token", token);
            console2.log("  quote", factory.quoteOf(token));
            console2.log("  feeRecipient", factory.feeRecipientOf(token));
            console2.log("  extraTaxBps", factory.extraTaxBpsOf(token));
            console2.log("  positionId", locker.positionOf(token));
        }
    }
}
