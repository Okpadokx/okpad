// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {TaxRouter} from "../src/TaxRouter.sol";

/// @notice Deploys OKPad direct Uniswap V3 launch contracts to X Layer Mainnet (chain ID 196).
contract DeployMainnet is Script {
    uint256 public constant MAINNET_CHAIN_ID = 196;
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address public constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address public constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address public constant QUOTER_V2 = 0xD1b797D92d87B688193A2B976eFc8D577D204343;
    address public constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;
    address public constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;

    function run() external {
        require(block.chainid == MAINNET_CHAIN_ID, "DeployMainnet: expected X Layer Mainnet 196");

        uint256 pk = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(pk);
        address platformTreasury = vm.envOr("PLATFORM_TREASURY", owner);

        vm.startBroadcast(pk);

        FeeRouter feeRouter = new FeeRouter(owner, platformTreasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        LpLocker locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        DirectLaunchFactory factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB
        );
        TaxRouter taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        _configureQuotes(factory);

        vm.stopBroadcast();

        console2.log("chainId", block.chainid);
        console2.log("owner", owner);
        console2.log("platformTreasury", platformTreasury);
        console2.log("WOKB", WOKB);
        console2.log("USDC", USDC);
        console2.log("UniswapV3Factory", V3_FACTORY);
        console2.log("NonfungiblePositionManager", NPM);
        console2.log("SwapRouter02", SWAP_ROUTER);
        console2.log("QuoterV2", QUOTER_V2);
        console2.log("Multicall3", MULTICALL3);
        console2.log("FeeRouter", address(feeRouter));
        console2.log("LpLocker", address(locker));
        console2.log("DirectLaunchFactory", address(factory));
        console2.log("TaxRouter", address(taxRouter));
        console2.log("CREATOR_BPS", feeRouter.CREATOR_BPS());
        console2.log("TREASURY_BPS", feeRouter.TREASURY_BPS());
        console2.log("BUYBACK_BPS", feeRouter.BUYBACK_BPS());
        console2.log("launchFeeOKB", factory.launchFeeOKB());
        console2.log("MAX_EXTRA_TAX_BPS", factory.MAX_EXTRA_TAX_BPS());
    }

    function _configureQuotes(DirectLaunchFactory factory) internal {
        // Default starting MC targets about $3,000 from live 196 pool prices at deploy preparation.
        factory.setQuote(USDC, true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
        factory.setQuote(0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5, true, 18, 20960769638453260288, 65502405120166438400, 131004810240332876800);
        factory.setQuote(0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171, true, 18, 7636165796207560704, 23863018113148627200, 47726036226297254400);
        factory.setQuote(0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072, true, 18, 19262118705261764608, 60194120953943014400, 120388241907886028800);
        factory.setQuote(0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f, true, 18, 8678584532928583680, 27120576665401824000, 54241153330803648000);
        factory.setQuote(0xE7E553Cd128F0011777323A0b44a7b96EA1CB540, true, 18, 4018587541908741120, 12558086068464816000, 25116172136929632000);
        factory.setQuote(0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e, true, 18, 19593849153728090112, 61230778605400281600, 122461557210800563200);
        factory.setQuote(0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB, true, 18, 40252735666794307584, 125789798958732211200, 251579597917464422400);
        factory.setQuote(0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56, true, 18, 4086488433016739840, 12770276353177312000, 25540552706354624000);
        factory.setQuote(0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f, true, 18, 10277744792957263872, 32117952477991449600, 64235904955982899200);
        factory.setQuote(0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90, true, 18, 10979109507379918848, 34309717210562246400, 68619434421124492800);
        factory.setQuote(0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0, true, 18, 6421243921516512256, 20066387254739100800, 40132774509478201600);
        factory.setQuote(0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8, true, 18, 38938971002109231104, 121684284381591347200, 243368568763182694400);
        factory.setQuote(0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8, true, 18, 49949228686738137088, 156091339646056678400, 312182679292113356800);
    }
}
