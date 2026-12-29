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
    address public constant FACTORY = 0x7cB17386c57036759610B8F663fDA51EBECC886c;
    address public constant FEE_ROUTER = 0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2;
    address public constant LP_LOCKER = 0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA;
    address public constant TAX_ROUTER = 0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3;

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
        console2.log("dividendFactory", factory.dividendFactory());
        console2.log("buybackExecutor", feeRouter.buybackExecutor());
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
