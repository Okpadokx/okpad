// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";

interface IPositionManagerOwnerOf {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title VerifyMainnet196
/// @notice Read-only invariant check for the live OKPad deployment on X Layer Mainnet (196).
/// @dev The contract addresses come from deployments/xlayer-196.json, so this always checks the suite the site and
///      tools use. To check another deployment file first (for example V1.6 before the switch), put it in
///      deployments/ and set DEPLOYMENT_MANIFEST=../deployments/<file>.json.
/// @dev Run WITHOUT --broadcast:
///      forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech
///      The script never calls vm.startBroadcast and only performs view calls.
contract VerifyMainnet196 is Script {
    uint256 internal constant MAINNET_CHAIN_ID = 196;

    string internal constant DEFAULT_MANIFEST = "../deployments/xlayer-196.json";
    string internal constant QUOTES_FILE = "../deployments/xlayer-196-quotes.json";

    address internal directLaunchFactory;
    address internal feeRouterAddr;
    address internal lpLocker;
    address internal taxRouterAddr;
    address internal tokenDeployer;
    address internal holderDividendFactory;
    address internal holderDividendPoolImpl;

    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant PLATFORM_TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    uint256 internal constant EXPECTED_QUOTE_COUNT = 29;
    uint256 internal constant EXPECTED_LAUNCH_FEE = 0.01 ether;

    uint256 internal checks;

    function run() external {
        require(block.chainid == MAINNET_CHAIN_ID, "expected X Layer Mainnet 196");
        console2.log("VerifyMainnet196: read-only check at block", block.number);

        _loadManifest();
        _checkBytecode();
        _checkPointers();
        _checkLocksAndConstants();
        _checkQuotes();
        _checkHolderDividends();
        _checkLockedLiquidity();

        FeeRouter feeRouter = FeeRouter(payable(feeRouterAddr));
        console2.log("mainToken", feeRouter.mainToken());
        console2.log("mainTokenLocked", feeRouter.mainTokenLocked());

        console2.log("checks passed", checks);
        console2.log("VerifyMainnet196 passed");
    }

    function _loadManifest() internal {
        string memory path = vm.envOr("DEPLOYMENT_MANIFEST", DEFAULT_MANIFEST);
        string memory json = vm.readFile(path);
        console2.log("manifest", path, vm.parseJsonString(json, ".version"));
        require(vm.parseJsonUint(json, ".chainId") == MAINNET_CHAIN_ID, "manifest is not for chain 196");
        directLaunchFactory = vm.parseJsonAddress(json, ".contracts.DirectLaunchFactory");
        feeRouterAddr = vm.parseJsonAddress(json, ".contracts.FeeRouter");
        lpLocker = vm.parseJsonAddress(json, ".contracts.LpLocker");
        taxRouterAddr = vm.parseJsonAddress(json, ".contracts.TaxRouter");
        tokenDeployer = vm.parseJsonAddress(json, ".contracts.LaunchpadTokenDeployer");
        holderDividendFactory = vm.parseJsonAddress(json, ".contracts.HolderDividendFactory");
        holderDividendPoolImpl = vm.parseJsonAddress(json, ".contracts.HolderDividendPool");
        console2.log("DirectLaunchFactory", directLaunchFactory);
    }

    function _checkBytecode() internal {
        _check(directLaunchFactory.code.length > 0, "DirectLaunchFactory bytecode");
        _check(feeRouterAddr.code.length > 0, "FeeRouter bytecode");
        _check(lpLocker.code.length > 0, "LpLocker bytecode");
        _check(taxRouterAddr.code.length > 0, "TaxRouter bytecode");
        _check(tokenDeployer.code.length > 0, "LaunchpadTokenDeployer bytecode");
        _check(holderDividendFactory.code.length > 0, "HolderDividendFactory bytecode");
        _check(holderDividendPoolImpl.code.length > 0, "HolderDividendPool implementation bytecode");
    }

    function _checkPointers() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(directLaunchFactory);
        FeeRouter feeRouter = FeeRouter(payable(feeRouterAddr));
        LpLocker locker = LpLocker(payable(lpLocker));
        TaxRouter taxRouter = TaxRouter(payable(taxRouterAddr));

        _check(address(factory.feeRouter()) == feeRouterAddr, "factory.feeRouter -> FeeRouter");
        _check(address(factory.lpLocker()) == lpLocker, "factory.lpLocker -> LpLocker");
        _check(factory.wokb() == WOKB, "factory.wokb -> WOKB");
        _check(address(factory.positionManager()) == NPM, "factory.positionManager -> NPM");

        _check(address(factory.tokenDeployer()) == tokenDeployer, "factory.tokenDeployer -> LaunchpadTokenDeployer");
        _check(factory.dividendFactory() == holderDividendFactory, "factory.dividendFactory -> HolderDividendFactory");
        _check(LaunchpadTokenDeployer(tokenDeployer).factory() == directLaunchFactory, "tokenDeployer.factory -> factory");

        _check(address(feeRouter.factory()) == directLaunchFactory, "FeeRouter.factory -> DirectLaunchFactory");
        _check(feeRouter.locker() == lpLocker, "FeeRouter.locker -> LpLocker");
        _check(feeRouter.taxRouter() == taxRouterAddr, "FeeRouter.taxRouter -> TaxRouter");
        _check(feeRouter.wokb() == WOKB, "FeeRouter.wokb -> WOKB");
        _check(feeRouter.platformTreasury() == PLATFORM_TREASURY, "FeeRouter.platformTreasury");

        _check(address(locker.factory()) == directLaunchFactory, "LpLocker.factory -> DirectLaunchFactory");
        _check(address(locker.feeRouter()) == feeRouterAddr, "LpLocker.feeRouter -> FeeRouter");
        _check(address(locker.positionManager()) == NPM, "LpLocker.positionManager -> NPM");

        _check(address(taxRouter.factory()) == directLaunchFactory, "TaxRouter.factory -> DirectLaunchFactory");
        _check(address(taxRouter.feeRouter()) == feeRouterAddr, "TaxRouter.feeRouter -> FeeRouter");
        _check(taxRouter.wokb() == WOKB, "TaxRouter.wokb -> WOKB");
    }

    function _checkLocksAndConstants() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(directLaunchFactory);
        FeeRouter feeRouter = FeeRouter(payable(feeRouterAddr));
        LpLocker locker = LpLocker(payable(lpLocker));

        _check(locker.factoryLocked(), "LpLocker.factoryLocked");
        _check(feeRouter.wiringLocked(), "FeeRouter.wiringLocked");
        _check(feeRouter.taxRouterLocked(), "FeeRouter.taxRouterLocked");

        _check(factory.launchFeeOKB() == EXPECTED_LAUNCH_FEE, "launchFeeOKB == 0.01 ether");
        _check(factory.allowedQuoteCount() == EXPECTED_QUOTE_COUNT, "allowedQuoteCount == 29");

        _check(feeRouter.CREATOR_BPS() == 7000, "CREATOR_BPS == 7000");
        _check(feeRouter.TREASURY_BPS() == 1000, "TREASURY_BPS == 1000");
        _check(feeRouter.BUYBACK_BPS() == 2000, "BUYBACK_BPS == 2000");
        _check(
            feeRouter.CREATOR_BPS() + feeRouter.TREASURY_BPS() + feeRouter.BUYBACK_BPS() == feeRouter.BPS_DENOMINATOR(),
            "70/10/20 sums to 100%"
        );

        _check(factory.TOTAL_SUPPLY() == 1_000_000_000 ether, "TOTAL_SUPPLY == 1e9");
        _check(factory.POOL_FEE() == 10_000, "POOL_FEE == 10000");
        _check(factory.MAX_EXTRA_TAX_BPS() == 500, "MAX_EXTRA_TAX_BPS == 500");
    }

    function _checkQuotes() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(directLaunchFactory);
        string memory quotes = vm.readFile(QUOTES_FILE);
        require(vm.parseJsonUint(quotes, ".totalQuotes") == EXPECTED_QUOTE_COUNT, "quotes file must list 29 quotes");
        for (uint256 i = 0; i < EXPECTED_QUOTE_COUNT; i++) {
            address listed = factory.allowedQuotes(i);
            address expected = vm.parseJsonAddress(quotes, string.concat(".quotes[", vm.toString(i), "].address"));
            require(listed == expected, "allowedQuotes order mismatch");
            (bool allowed,,,,) = factory.quoteConfig(listed);
            require(allowed, "listed quote disabled");
        }
        checks++;
        console2.log("[ok] 29 allowlisted quotes match deployments/xlayer-196-quotes.json and are enabled");
        _check(factory.startingMcForPreset(0) == 32 ether, "WOKB preset 0 == 32 OKB");
        _check(factory.startingMcForPreset(1) == 100 ether, "WOKB preset 1 == 100 OKB");
        _check(factory.startingMcForPreset(2) == 200 ether, "WOKB preset 2 == 200 OKB");
    }

    function _checkHolderDividends() internal {
        HolderDividendFactory dividends = HolderDividendFactory(holderDividendFactory);
        _check(dividends.poolImplementation() == holderDividendPoolImpl, "HolderDividendFactory.poolImplementation");
        _check(dividends.feeRouter() == feeRouterAddr, "HolderDividendFactory.feeRouter -> FeeRouter");
        _check(dividends.launchFactory() == directLaunchFactory, "HolderDividendFactory.launchFactory -> factory");
    }

    function _checkLockedLiquidity() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(directLaunchFactory);
        LpLocker locker = LpLocker(payable(lpLocker));
        uint256 count = factory.tokenCount();
        for (uint256 i = 0; i < count; i++) {
            address token = factory.tokenAt(i);
            require(factory.isLaunchToken(token), "tokenAt not launch token");
            uint256 tokenId = locker.positionOf(token);
            require(tokenId != 0, "launch token has no locked position");
            require(locker.tokenOfPosition(tokenId) == token, "tokenOfPosition mismatch");
            require(IPositionManagerOwnerOf(NPM).ownerOf(tokenId) == lpLocker, "LP NFT not owned by LpLocker");
        }
        checks++;
        console2.log("[ok] LP NFTs owned by LpLocker for launched tokens:", count);
    }

    function _check(bool condition, string memory label) internal {
        require(condition, label);
        checks++;
        console2.log("[ok]", label);
    }
}
