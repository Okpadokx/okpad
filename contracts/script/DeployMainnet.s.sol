// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

/// @notice Deploys OKPad V1.5 (Cancun EVM) direct Uniswap V3 launch contracts to X Layer Mainnet (chain ID 196).
/// @dev Configures 29 liquid quote pairs (WOKB + 28 ERC-20 quotes) and 25 TWAP-guarded quote conversion routes
///      (3 direct WOKB(500) + 16 two-hop via USDG(500) + 6 two-hop via USDC(500)).
///      Quotes without a viable liquid V3 route as of Dec 29, 2026 (wGOOGLx, wMSTRx, wCRCLx) are left
///      unconfigured until liquid pools exist.
contract DeployMainnet is Script {
    uint256 public constant MAINNET_CHAIN_ID = 196;
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address public constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address public constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address public constant QUOTER_V2 = 0xD1b797D92d87B688193A2B976eFc8D577D204343;
    address public constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;
    address public constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address public constant EXPECTED_PLATFORM_TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address public constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address public constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;

    function run() external {
        require(block.chainid == MAINNET_CHAIN_ID, "DeployMainnet: expected X Layer Mainnet 196");

        uint256 pk = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(pk);
        address platformTreasury = vm.envAddress("PLATFORM_TREASURY");
        require(
            platformTreasury == EXPECTED_PLATFORM_TREASURY,
            "DeployMainnet: PLATFORM_TREASURY mismatch for X Layer Mainnet 196"
        );

        vm.startBroadcast(pk);

        FeeRouter feeRouter = new FeeRouter(owner, platformTreasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        LpLocker locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        DirectLaunchFactory factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        TaxRouter taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        HolderDividendFactory dividendFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), SWAP_ROUTER, NPM, V3_FACTORY, WOKB
        );
        dividendFactory.setTaxRouter(address(taxRouter));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(dividendFactory));
        _configureQuotes(factory);
        _configureQuoteConversionRoutes(feeRouter);
        feeRouter.lockQuoteConversionRoutes();

        vm.stopBroadcast();

        // Post-deploy invariants (one-shot wiring & quote count)
        require(tokenDeployer.factory() == address(factory), "DeployMainnet: tokenDeployer.factory mismatch");
        require(address(factory.tokenDeployer()) == address(tokenDeployer), "DeployMainnet: factory.tokenDeployer mismatch");
        require(address(locker.factory()) == address(factory), "DeployMainnet: locker.factory mismatch");
        require(address(feeRouter.factory()) == address(factory), "DeployMainnet: feeRouter.factory mismatch");
        require(feeRouter.locker() == address(locker), "DeployMainnet: feeRouter.locker mismatch");
        require(feeRouter.taxRouter() == address(taxRouter), "DeployMainnet: feeRouter.taxRouter mismatch");
        require(factory.dividendFactory() == address(dividendFactory), "DeployMainnet: dividendFactory mismatch");
        require(dividendFactory.owner() == owner, "DeployMainnet: dividendFactory.owner mismatch");
        require(dividendFactory.feeRouter() == address(feeRouter), "DeployMainnet: dividendFactory.feeRouter mismatch");
        require(dividendFactory.launchFactory() == address(factory), "DeployMainnet: dividendFactory.launchFactory mismatch");
        require(dividendFactory.lpLocker() == address(locker), "DeployMainnet: dividendFactory.lpLocker mismatch");
        require(dividendFactory.swapRouter() == SWAP_ROUTER, "DeployMainnet: dividendFactory.swapRouter mismatch");
        require(dividendFactory.positionManager() == NPM, "DeployMainnet: dividendFactory.positionManager mismatch");
        require(dividendFactory.v3Factory() == V3_FACTORY, "DeployMainnet: dividendFactory.v3Factory mismatch");
        require(dividendFactory.wokb() == WOKB, "DeployMainnet: dividendFactory.wokb mismatch");
        require(dividendFactory.taxRouter() == address(taxRouter), "DeployMainnet: dividendFactory.taxRouter mismatch");
        require(feeRouter.platformTreasury() == EXPECTED_PLATFORM_TREASURY, "DeployMainnet: platformTreasury mismatch");
        require(factory.allowedQuoteCount() == 29, "DeployMainnet: expected 29 allowlisted quotes");
        require(feeRouter.quoteRoutesLocked(), "DeployMainnet: quoteRoutesLocked must be true");

        console2.log("chainId", block.chainid);
        console2.log("owner", owner);
        console2.log("platformTreasury", platformTreasury);
        console2.log("WOKB", WOKB);
        console2.log("USDC", USDC);
        console2.log("USDG", USDG);
        console2.log("USDT0", USDT0);
        console2.log("UniswapV3Factory", V3_FACTORY);
        console2.log("NonfungiblePositionManager", NPM);
        console2.log("SwapRouter02", SWAP_ROUTER);
        console2.log("QuoterV2", QUOTER_V2);
        console2.log("Multicall3", MULTICALL3);
        console2.log("FeeRouter", address(feeRouter));
        console2.log("LpLocker", address(locker));
        console2.log("LaunchpadTokenDeployer", address(tokenDeployer));
        console2.log("DirectLaunchFactory", address(factory));
        console2.log("TaxRouter", address(taxRouter));
        console2.log("HolderDividendFactory", address(dividendFactory));
        console2.log("HolderDividendPoolImplementation", dividendFactory.poolImplementation());
        console2.log("allowedQuoteCount", factory.allowedQuoteCount());
        console2.log("CREATOR_BPS", feeRouter.CREATOR_BPS());
        console2.log("TREASURY_BPS", feeRouter.TREASURY_BPS());
        console2.log("BUYBACK_BPS", feeRouter.BUYBACK_BPS());
        console2.log("launchFeeOKB", factory.launchFeeOKB());
        console2.log("MAX_EXTRA_TAX_BPS", factory.MAX_EXTRA_TAX_BPS());
    }

    function _configureQuotes(DirectLaunchFactory factory) internal {
        // 28 deep ERC-20 quotes (+ WOKB enabled in constructor = 29 liquid quote pairs).
        // Excluded in V1.1 due to <$600 pool depth:
        //   - wHOODx (0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8)
        //   - wCOINx (0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e)
        //   - wAMZNx (0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90)
        // USDC (USDC)
        factory.setQuote(0xB6CEceAB302E2E4948951eE7843FC24E92933061, true, 6, 3000000000, 9375000000, 18750000000);
        // wNVDAx (NVDA xStock)
        factory.setQuote(0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5, true, 18, 20960769638453260288, 65502405120166438400, 131004810240332876800);
        // wTSLAx (TSLA xStock)
        factory.setQuote(0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171, true, 18, 7636165796207560704, 23863018113148627200, 47726036226297254400);
        // wSPCXx (SPCX xStock)
        factory.setQuote(0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072, true, 18, 19262118705261764608, 60194120953943014400, 120388241907886028800);
        // wAAPLx (AAPL xStock)
        factory.setQuote(0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f, true, 18, 8678584532928583680, 27120576665401824000, 54241153330803648000);
        // wSPYx (SPY xStock)
        factory.setQuote(0xE7E553Cd128F0011777323A0b44a7b96EA1CB540, true, 18, 4018587541908741120, 12558086068464816000, 25116172136929632000);
        // wMSTRx (MSTR xStock)
        factory.setQuote(0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB, true, 18, 40252735666794307584, 125789798958732211200, 251579597917464422400);
        // wMETAx (META xStock)
        factory.setQuote(0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56, true, 18, 4086488433016739840, 12770276353177312000, 25540552706354624000);
        // wGOOGLx (GOOGL xStock)
        factory.setQuote(0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f, true, 18, 10277744792957263872, 32117952477991449600, 64235904955982899200);
        // wMSFTx (MSFT xStock)
        factory.setQuote(0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0, true, 18, 6421243921516512256, 20066387254739100800, 40132774509478201600);
        // wCRCLx (CRCL xStock)
        factory.setQuote(0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8, true, 18, 49949228686738137088, 156091339646056678400, 312182679292113356800);
        // USDG (Global Dollar)
        factory.setQuote(0x4ae46a509F6b1D9056937BA4500cb143933D2dc8, true, 6, 2999230153, 9372594228, 18745188456);
        // USDT0 (USD₮0)
        factory.setQuote(0x779Ded0c9e1022225f8E0630b35a9b54bE713736, true, 6, 3002248911, 9382027846, 18764055693);
        // xBTC (OKX Wrapped BTC)
        factory.setQuote(0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f, true, 8, 6197703, 19367821, 38735643);
        // xETH (OKX Wrapped ETH)
        factory.setQuote(0xE7B000003A45145decf8a28FC755aD5eC5EA025A, true, 18, 1923895085671386364, 6012172142723082387, 12024344285446164775);
        // xSOL (OKX Wrapped SOL)
        factory.setQuote(0x505000008DE8748DBd4422ff4687a4FC9bEba15b, true, 9, 50662581911, 158320568471, 316641136943);
        // wQQQx (QQQ xStock)
        factory.setQuote(0x4C1AE29c159838fC1b224636E28E086EB69101f7, true, 18, 4410769502426843191, 13783654695083884971, 27567309390167769943);
        // wPOPMTx (POPMT xStock)
        factory.setQuote(0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0, true, 18, 168170484798429886591, 525532764995093395596, 1051065529990186791193);
        // wXIAOx (XIAO xStock)
        factory.setQuote(0x076CF393E701839FC7a5832D2c68AaFA235682AE, true, 18, 977256328293058789238, 3053926025915808716368, 6107852051831617432737);
        // wGMEx (GME xStock)
        factory.setQuote(0x459D3ae62B86cC6125e06260DddFd3AFED24A877, true, 18, 134028242885924066220, 418838259018512706937, 837676518037025413875);
        // wTCENTx (TCENT xStock)
        factory.setQuote(0x41333Df9E7639188BBfca5522dC4844398Af9f9E, true, 18, 66558814371534696608, 207996294911045926900, 415992589822091853800);
        // wBRK.Bx (BRK.B xStock)
        factory.setQuote(0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df, true, 18, 5099093043103264079, 15934665759697700246, 31869331519395400493);
        // wKOx (KO xStock)
        factory.setQuote(0xE4784B45415AAc58b289f9373314261c788C91e8, true, 18, 30950236329436835934, 96719488529490112293, 193438977058980224587);
        // wANTx (ANT xStock)
        factory.setQuote(0xabec6AeAb037b77c09a2a99264F9C81a35B02649, true, 18, 19070238001858288297, 59594493755807150928, 119188987511614301856);
        // wMCDx (MCD xStock)
        factory.setQuote(0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37, true, 18, 10163454805156971474, 31760796266115535856, 63521592532231071712);
        // wMEITx (MEIT xStock)
        factory.setQuote(0xad1b65C8556957cf23d1B5e9accdc449b415fA97, true, 18, 336196280390109660427, 1050613376219092688834, 2101226752438185377668);
        // wTTWOx (TTWO xStock)
        factory.setQuote(0xC30A91A854cFff001656cEA8F76005009bf62546, true, 18, 14293385629664254903, 44666830092700796571, 89333660185401593143);
        // wBABAx (BABA xStock)
        factory.setQuote(0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b, true, 18, 35944650205658342555, 112327031892682320484, 224654063785364640968);
    }

    /// @notice Configures all 25 viable live X Layer V3 quote-to-WOKB conversion routes (Dec 29, 2026 scan).
    ///         - 3 direct 1-hop routes (50-75 bps deviation): USDC, USDG, USDT0 -> WOKB(500).
    ///         - 16 two-hop routes via USDG(500) -> WOKB(500): wNVDAx, wSPCXx, wSPYx, wMETAx, wMSFTx, xBTC,
    ///           xETH, xSOL, wTCENTx, wBRK.Bx, wKOx, wANTx, wMCDx, wMEITx, wTTWOx, wBABAx.
    ///         - 6 two-hop routes via USDC(500) -> WOKB(500): wTSLAx, wAAPLx, wQQQx, wPOPMTx, wXIAOx, wGMEx.
    ///         - 3 quotes without a viable liquid V3 route left unconfigured:
    ///           wGOOGLx (~$17.78 USDC), wMSTRx (~$1.34 USDG), wCRCLx (~$0.61 USDG).
    function _configureQuoteConversionRoutes(FeeRouter feeRouter) internal {
        // --- 1-hop direct stablecoin -> WOKB(500) routes (0.50%-0.75% deviation) ---
        // USDC -> WOKB(500)
        feeRouter.setQuoteConversionRoute(USDC, 500, address(0), 0, 50, 5e6, 2_500e6);
        // USDG -> WOKB(500)
        feeRouter.setQuoteConversionRoute(USDG, 500, address(0), 0, 50, 5e6, 2_500e6);
        // USDT0 -> WOKB(500)
        feeRouter.setQuoteConversionRoute(USDT0, 500, address(0), 0, 75, 5e6, 1_500e6);

        // --- 2-hop xAssets -> USDG(500) -> WOKB(500) (1.00% hop1, 0.50% hop2 via USDG route) ---
        // xBTC (8 dec)
        feeRouter.setQuoteConversionRoute(0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f, 500, USDG, 500, 100, 10_000, 3_000_000);
        // xETH (18 dec)
        feeRouter.setQuoteConversionRoute(0xE7B000003A45145decf8a28FC755aD5eC5EA025A, 500, USDG, 500, 100, 0.003 ether, 1 ether);
        // xSOL (9 dec)
        feeRouter.setQuoteConversionRoute(0x505000008DE8748DBd4422ff4687a4FC9bEba15b, 500, USDG, 500, 100, 80_000_000, 25_000_000_000);

        // --- 2-hop xStocks -> USDG(500) -> WOKB(500) (1.50% hop1, 0.50% hop2 via USDG route) ---
        // wNVDAx ($412k USDG depth)
        feeRouter.setQuoteConversionRoute(0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5, 500, USDG, 500, 150, 0.035 ether, 10 ether);
        // wSPCXx ($666k USDG depth)
        feeRouter.setQuoteConversionRoute(0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072, 500, USDG, 500, 150, 0.03 ether, 10 ether);
        // wSPYx ($1.225M USDG depth)
        feeRouter.setQuoteConversionRoute(0xE7E553Cd128F0011777323A0b44a7b96EA1CB540, 500, USDG, 500, 150, 0.007 ether, 2 ether);
        // wMETAx ($137k USDG depth)
        feeRouter.setQuoteConversionRoute(0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56, 500, USDG, 500, 150, 0.007 ether, 2 ether);
        // wMSFTx ($163k USDG depth)
        feeRouter.setQuoteConversionRoute(0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0, 500, USDG, 500, 150, 0.01 ether, 3 ether);
        // wTCENTx ($42.7k USDG depth)
        feeRouter.setQuoteConversionRoute(0x41333Df9E7639188BBfca5522dC4844398Af9f9E, 500, USDG, 500, 150, 0.1 ether, 20 ether);
        // wBRK.Bx ($71.8k USDG depth)
        feeRouter.setQuoteConversionRoute(0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df, 500, USDG, 500, 150, 0.008 ether, 2 ether);
        // wKOx ($31.3k USDG depth)
        feeRouter.setQuoteConversionRoute(0xE4784B45415AAc58b289f9373314261c788C91e8, 500, USDG, 500, 150, 0.05 ether, 10 ether);
        // wANTx ($15.1k USDG depth)
        feeRouter.setQuoteConversionRoute(0xabec6AeAb037b77c09a2a99264F9C81a35B02649, 500, USDG, 500, 150, 0.03 ether, 5 ether);
        // wMCDx ($20.3k USDG depth)
        feeRouter.setQuoteConversionRoute(0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37, 500, USDG, 500, 150, 0.017 ether, 3 ether);
        // wMEITx ($6.17k USDG depth)
        feeRouter.setQuoteConversionRoute(0xad1b65C8556957cf23d1B5e9accdc449b415fA97, 500, USDG, 500, 150, 0.5 ether, 30 ether);
        // wTTWOx ($7.95k USDG depth)
        feeRouter.setQuoteConversionRoute(0xC30A91A854cFff001656cEA8F76005009bf62546, 500, USDG, 500, 150, 0.025 ether, 2 ether);
        // wBABAx ($2.67k USDG depth)
        feeRouter.setQuoteConversionRoute(0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b, 500, USDG, 500, 150, 0.06 ether, 2 ether);

        // --- 2-hop xStocks -> USDC(500) -> WOKB(500) (1.50% hop1, 0.50% hop2 via USDC route) ---
        // wTSLAx ($722k USDC depth)
        feeRouter.setQuoteConversionRoute(0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171, 500, USDC, 500, 150, 0.012 ether, 4 ether);
        // wAAPLx ($97k USDC depth)
        feeRouter.setQuoteConversionRoute(0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f, 500, USDC, 500, 150, 0.015 ether, 4 ether);
        // wQQQx ($875k USDC depth)
        feeRouter.setQuoteConversionRoute(0x4C1AE29c159838fC1b224636E28E086EB69101f7, 500, USDC, 500, 150, 0.007 ether, 2 ether);
        // wPOPMTx ($117k USDC depth)
        feeRouter.setQuoteConversionRoute(0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0, 500, USDC, 500, 150, 0.25 ether, 80 ether);
        // wXIAOx ($113k USDC depth)
        feeRouter.setQuoteConversionRoute(0x076CF393E701839FC7a5832D2c68AaFA235682AE, 500, USDC, 500, 150, 1.5 ether, 450 ether);
        // wGMEx ($93k USDC depth)
        feeRouter.setQuoteConversionRoute(0x459D3ae62B86cC6125e06260DddFd3AFED24A877, 500, USDC, 500, 150, 0.2 ether, 60 ether);
    }
}
