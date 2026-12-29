// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";

interface IPositionManagerOwnerOf {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title VerifyMainnet196
/// @notice Read-only invariant check for the live OKPad V1 deployment on X Layer Mainnet (196).
/// @dev Run WITHOUT --broadcast:
///      forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech
///      The script never calls vm.startBroadcast and only performs view calls.
contract VerifyMainnet196 is Script {
    uint256 internal constant MAINNET_CHAIN_ID = 196;

    address internal constant DIRECT_LAUNCH_FACTORY = 0x7cB17386c57036759610B8F663fDA51EBECC886c;
    address internal constant FEE_ROUTER = 0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2;
    address internal constant LP_LOCKER = 0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA;
    address internal constant TAX_ROUTER = 0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3;
    address internal constant HOLDER_DIVIDEND_FACTORY = 0x4De88b13117332bb16e4D3517d7B8477088E1fEA;
    address internal constant HOLDER_DIVIDEND_POOL_IMPL = 0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7;

    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant PLATFORM_TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    uint256 internal constant EXPECTED_QUOTE_COUNT = 29;
    uint256 internal constant EXPECTED_LAUNCH_FEE = 0.01 ether;

    uint256 internal checks;

    function run() external {
        require(block.chainid == MAINNET_CHAIN_ID, "expected X Layer Mainnet 196");
        console2.log("VerifyMainnet196: read-only check at block", block.number);

        _checkBytecode();
        _checkPointers();
        _checkLocksAndConstants();
        _checkQuotes();
        _checkHolderDividends();
        _checkLockedLiquidity();

        FeeRouter feeRouter = FeeRouter(payable(FEE_ROUTER));
        console2.log("mainToken", feeRouter.mainToken());
        console2.log("mainTokenLocked", feeRouter.mainTokenLocked());

        console2.log("checks passed", checks);
        console2.log("VerifyMainnet196 passed");
    }

    function _checkBytecode() internal {
        _check(DIRECT_LAUNCH_FACTORY.code.length > 0, "DirectLaunchFactory bytecode");
        _check(FEE_ROUTER.code.length > 0, "FeeRouter bytecode");
        _check(LP_LOCKER.code.length > 0, "LpLocker bytecode");
        _check(TAX_ROUTER.code.length > 0, "TaxRouter bytecode");
        _check(HOLDER_DIVIDEND_FACTORY.code.length > 0, "HolderDividendFactory bytecode");
        _check(HOLDER_DIVIDEND_POOL_IMPL.code.length > 0, "HolderDividendPool implementation bytecode");
    }

    function _checkPointers() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(DIRECT_LAUNCH_FACTORY);
        FeeRouter feeRouter = FeeRouter(payable(FEE_ROUTER));
        LpLocker locker = LpLocker(payable(LP_LOCKER));
        TaxRouter taxRouter = TaxRouter(payable(TAX_ROUTER));

        _check(address(factory.feeRouter()) == FEE_ROUTER, "factory.feeRouter -> FeeRouter");
        _check(address(factory.lpLocker()) == LP_LOCKER, "factory.lpLocker -> LpLocker");
        _check(factory.wokb() == WOKB, "factory.wokb -> WOKB");
        _check(address(factory.positionManager()) == NPM, "factory.positionManager -> NPM");

        _check(address(feeRouter.factory()) == DIRECT_LAUNCH_FACTORY, "FeeRouter.factory -> DirectLaunchFactory");
        _check(feeRouter.locker() == LP_LOCKER, "FeeRouter.locker -> LpLocker");
        _check(feeRouter.taxRouter() == TAX_ROUTER, "FeeRouter.taxRouter -> TaxRouter");
        _check(feeRouter.wokb() == WOKB, "FeeRouter.wokb -> WOKB");
        _check(feeRouter.platformTreasury() == PLATFORM_TREASURY, "FeeRouter.platformTreasury");

        _check(address(locker.factory()) == DIRECT_LAUNCH_FACTORY, "LpLocker.factory -> DirectLaunchFactory");
        _check(address(locker.feeRouter()) == FEE_ROUTER, "LpLocker.feeRouter -> FeeRouter");
        _check(address(locker.positionManager()) == NPM, "LpLocker.positionManager -> NPM");

        _check(address(taxRouter.factory()) == DIRECT_LAUNCH_FACTORY, "TaxRouter.factory -> DirectLaunchFactory");
        _check(address(taxRouter.feeRouter()) == FEE_ROUTER, "TaxRouter.feeRouter -> FeeRouter");
        _check(taxRouter.wokb() == WOKB, "TaxRouter.wokb -> WOKB");
    }

    function _checkLocksAndConstants() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(DIRECT_LAUNCH_FACTORY);
        FeeRouter feeRouter = FeeRouter(payable(FEE_ROUTER));
        LpLocker locker = LpLocker(payable(LP_LOCKER));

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
        DirectLaunchFactory factory = DirectLaunchFactory(DIRECT_LAUNCH_FACTORY);
        address[29] memory expected = _expectedQuotes();
        for (uint256 i = 0; i < EXPECTED_QUOTE_COUNT; i++) {
            address listed = factory.allowedQuotes(i);
            require(listed == expected[i], "allowedQuotes order mismatch");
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
        HolderDividendFactory dividends = HolderDividendFactory(HOLDER_DIVIDEND_FACTORY);
        _check(dividends.poolImplementation() == HOLDER_DIVIDEND_POOL_IMPL, "HolderDividendFactory.poolImplementation");
        _check(dividends.feeRouter() == FEE_ROUTER, "HolderDividendFactory.feeRouter -> FeeRouter");
        _check(dividends.launchFactory() == DIRECT_LAUNCH_FACTORY, "HolderDividendFactory.launchFactory -> factory");
    }

    function _checkLockedLiquidity() internal {
        DirectLaunchFactory factory = DirectLaunchFactory(DIRECT_LAUNCH_FACTORY);
        LpLocker locker = LpLocker(payable(LP_LOCKER));
        uint256 count = factory.tokenCount();
        for (uint256 i = 0; i < count; i++) {
            address token = factory.tokenAt(i);
            require(factory.isLaunchToken(token), "tokenAt not launch token");
            uint256 tokenId = locker.positionOf(token);
            require(tokenId != 0, "launch token has no locked position");
            require(locker.tokenOfPosition(tokenId) == token, "tokenOfPosition mismatch");
            require(IPositionManagerOwnerOf(NPM).ownerOf(tokenId) == LP_LOCKER, "LP NFT not owned by LpLocker");
        }
        checks++;
        console2.log("[ok] LP NFTs owned by LpLocker for launched tokens:", count);
    }

    function _check(bool condition, string memory label) internal {
        require(condition, label);
        checks++;
        console2.log("[ok]", label);
    }

    /// @dev Order of deployments/xlayer-196-quotes.json.
    function _expectedQuotes() internal pure returns (address[29] memory q) {
        q[0] = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
        q[1] = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
        q[2] = 0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5;
        q[3] = 0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171;
        q[4] = 0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072;
        q[5] = 0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f;
        q[6] = 0xE7E553Cd128F0011777323A0b44a7b96EA1CB540;
        q[7] = 0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB;
        q[8] = 0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56;
        q[9] = 0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f;
        q[10] = 0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0;
        q[11] = 0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8;
        q[12] = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
        q[13] = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
        q[14] = 0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f;
        q[15] = 0xE7B000003A45145decf8a28FC755aD5eC5EA025A;
        q[16] = 0x505000008DE8748DBd4422ff4687a4FC9bEba15b;
        q[17] = 0x4C1AE29c159838fC1b224636E28E086EB69101f7;
        q[18] = 0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0;
        q[19] = 0x076CF393E701839FC7a5832D2c68AaFA235682AE;
        q[20] = 0x459D3ae62B86cC6125e06260DddFd3AFED24A877;
        q[21] = 0x41333Df9E7639188BBfca5522dC4844398Af9f9E;
        q[22] = 0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df;
        q[23] = 0xE4784B45415AAc58b289f9373314261c788C91e8;
        q[24] = 0xabec6AeAb037b77c09a2a99264F9C81a35B02649;
        q[25] = 0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37;
        q[26] = 0xad1b65C8556957cf23d1B5e9accdc449b415fA97;
        q[27] = 0xC30A91A854cFff001656cEA8F76005009bf62546;
        q[28] = 0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b;
    }
}
