// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {DeployMainnet} from "../script/DeployMainnet.s.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {IUniswapV3Pool} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @title V1_2AllQuotesForkMatrixTest
/// @notice Exhaustive X Layer Mainnet (196) fork matrix testing every one of the 29
///         allowlisted quote assets in both token orderings (token < quote and token > quote)
///         plus all 3 market-cap presets on extreme-decimal quotes against a freshly deployed
///         Cancun-compiled contract set.
contract V1_2AllQuotesForkMatrixTest is Test, DeployMainnet {
    address internal constant XBTC = 0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f;
    address internal constant XSOL = 0x505000008DE8748DBd4422ff4687a4FC9bEba15b;
    address internal constant WNVDAX = 0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5;
    address internal constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal owner = makeAddr("v12MatrixOwner");
    FeeRouter internal feeRouter;
    LpLocker internal LOCKER;
    DirectLaunchFactory internal FACTORY;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    function setUp() public {
        if (block.chainid != MAINNET_CHAIN_ID) return;

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, TREASURY, WOKB, SWAP_ROUTER, V3_FACTORY);
        LOCKER = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        FACTORY = new DirectLaunchFactory(
            owner, address(feeRouter), address(LOCKER), NPM, V3_FACTORY, SWAP_ROUTER, WOKB
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(FACTORY));
        taxRouter = new TaxRouter(address(FACTORY), address(feeRouter), SWAP_ROUTER, WOKB);
        divFactory = new HolderDividendFactory(owner, address(feeRouter), address(FACTORY), address(LOCKER), SWAP_ROUTER, NPM, V3_FACTORY, WOKB);
        divFactory.setTaxRouter(address(taxRouter));

        LOCKER.setFactory(address(FACTORY));
        feeRouter.setWiring(address(FACTORY), address(LOCKER));
        feeRouter.setTaxRouter(address(taxRouter));
        FACTORY.setDividendFactory(address(divFactory));
        _configureQuotes(FACTORY);
        vm.stopPrank();
    }

    function _findOrderingSalts(address launcher, string memory name, string memory sym, address quote)
        internal
        view
        returns (bytes32 saltBelow, bytes32 saltAbove)
    {
        bool foundBelow;
        bool foundAbove;
        for (uint256 i = 1; i < 400 && (!foundBelow || !foundAbove); i++) {
            bytes32 s = keccak256(abi.encode(quote, i));
            address pred = FACTORY.predictToken(launcher, name, sym, s);
            if (!foundBelow && pred < quote) {
                saltBelow = s;
                foundBelow = true;
            }
            if (!foundAbove && pred > quote) {
                saltAbove = s;
                foundAbove = true;
            }
        }
        assertTrue(foundBelow, "failed to find token < quote salt");
        assertTrue(foundAbove, "failed to find token > quote salt");
    }

    function _launchAndAssert(
        address launcher,
        string memory name,
        string memory sym,
        address quote,
        uint8 preset,
        bytes32 salt,
        bool expectBelow
    ) internal {
        uint256 fee = FACTORY.launchFeeOKB();
        vm.prank(launcher);
        (address token, uint256 posId,) = FACTORY.launchQuoted{value: fee}(
            name, sym, "", launcher, preset, salt, 0, quote, 0, 0
        );

        assertTrue(expectBelow ? token < quote : token > quote, "token ordering mismatch");
        assertTrue(FACTORY.isLaunchToken(token), "not registered as launch token");
        assertEq(FACTORY.quoteOf(token), quote, "quote mismatch");
        assertEq(LOCKER.positionOf(token), posId, "locker position mismatch");
        assertEq(IERC721(NPM).ownerOf(posId), address(LOCKER), "LP NFT not owned by locker");
        assertEq(IERC20(token).balanceOf(address(FACTORY)), 0, "leftover tokens on factory");

        DirectLaunchFactory.TokenInfo memory info = FACTORY.getTokenInfo(token);
        assertEq(info.tokenIsToken0, expectBelow, "tokenIsToken0 flag mismatch");
        (,,,, uint16 cardNext,,) = IUniswapV3Pool(info.pool).slot0();
        assertGe(cardNext, 16, "observationCardinalityNext < 16");
    }

    /// @notice Tests all 29 allowlisted quotes in BOTH token orderings (58 launches total).
    function test_Fork_V1_2_All29Quotes_BothTokenOrderings() public {
        uint256 count = FACTORY.allowedQuoteCount();
        assertEq(count, 29, "expected 29 allowlisted quotes");

        address launcher = makeAddr("matrixLauncher");
        vm.deal(launcher, 5 ether);

        for (uint256 i = 0; i < count; i++) {
            address quote = FACTORY.allowedQuotes(i);
            (bool allowed,,,,) = FACTORY.quoteConfig(quote);
            assertTrue(allowed, "quote in allowedQuotes not enabled");

            // Find salt for token < quote at current launchNonce, launch, then find salt for token > quote
            (bytes32 saltBelow,) = _findOrderingSalts(launcher, "MatrixBelow", "MBLW", quote);
            _launchAndAssert(launcher, "MatrixBelow", "MBLW", quote, 0, saltBelow, true);

            (, bytes32 saltAbove) = _findOrderingSalts(launcher, "MatrixAbove", "MABV", quote);
            _launchAndAssert(launcher, "MatrixAbove", "MABV", quote, 0, saltAbove, false);
        }
        console2.log("All 29 quotes x 2 orderings (58 Cancun-compiled launches) passed.");
    }

    /// @notice Tests all 3 market-cap presets (0, 1, 2) in both orderings for extreme-decimal quotes.
    function test_Fork_V1_2_AllPresets_ExtremeDecimals_BothOrderings() public {
        address[5] memory quotes = [WOKB, USDC, XBTC, XSOL, WNVDAX];
        address launcher = makeAddr("presetLauncher");
        vm.deal(launcher, 5 ether);

        for (uint256 q = 0; q < quotes.length; q++) {
            address quote = quotes[q];
            for (uint8 preset = 0; preset < 3; preset++) {
                (bytes32 saltBelow,) = _findOrderingSalts(launcher, "PresetBelow", "PBLW", quote);
                _launchAndAssert(launcher, "PresetBelow", "PBLW", quote, preset, saltBelow, true);

                (, bytes32 saltAbove) = _findOrderingSalts(launcher, "PresetAbove", "PABV", quote);
                _launchAndAssert(launcher, "PresetAbove", "PABV", quote, preset, saltAbove, false);
            }
        }
        console2.log("All 5 extreme-decimal quotes x 3 presets x 2 orderings (30 Cancun-compiled launches) passed.");
    }
}
