// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";

/// @notice Read-only inspection of the live OKPad deployment on X Layer Mainnet (196).
/// @dev Does not broadcast. Run with:
///      forge script script/InspectFactory.s.sol --rpc-url https://rpc.xlayer.tech
contract InspectFactory is Script {
    address public constant FACTORY = 0x6312F9f362d13fc18b1CD38ADECf451175b55b74;
    address public constant FEE_ROUTER = 0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87;
    address public constant LP_LOCKER = 0xA4863CAFbD7B000920481DE217A37bF024D1AD30;
    address public constant TAX_ROUTER = 0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed;

    function run() external view {
        require(block.chainid == 196, "InspectFactory: expected X Layer Mainnet 196");

        DirectLaunchFactory factory = DirectLaunchFactory(FACTORY);
        FeeRouter feeRouter = FeeRouter(payable(FEE_ROUTER));
        LpLocker locker = LpLocker(payable(LP_LOCKER));
        TaxRouter taxRouter = TaxRouter(payable(TAX_ROUTER));

        console2.log("chainId", block.chainid);
        console2.log("tokenCount", factory.tokenCount());
        console2.log("allowedQuoteCount", factory.allowedQuoteCount());
        console2.log("launchFeeOKB", factory.launchFeeOKB());
        console2.log("launchNonce", factory.launchNonce());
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
