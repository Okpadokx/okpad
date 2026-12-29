// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice Mainnet 196 fork proofs for multi-quote launches and capped immutable extra tax.
contract MultiQuoteTaxForkTest is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address internal constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address internal constant WNVDAX = 0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5;
    address internal constant WTSLAX = 0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    address internal owner = address(this);
    address internal trader = address(0xB0B);
    address internal feeRecipient = address(0xCA201);
    address internal treasury = address(0xFEE);

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);
        vm.deal(owner, 5_000 ether);
        vm.deal(trader, 5_000 ether);
        vm.deal(feeRecipient, 1 ether);
        vm.deal(treasury, 1 ether);

        feeRouter = new FeeRouter(owner, treasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));

        factory.setQuote(USDC, true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
        factory.setQuote(WNVDAX, true, 18, 20960769638453260288, 65502405120166438400, 131004810240332876800);
        factory.setQuote(WTSLAX, true, 18, 7636165796207560704, 23863018113148627200, 47726036226297254400);
    }

    function test_Fork_USDC_BothOrders_ZeroAndCustomTax() public {
        _quoteCase(USDC, true, 0, "UsdcLow", "USDL");
        _quoteCase(USDC, false, 200, "UsdcHigh", "USDH");
    }

    function test_Fork_WNVDAX_BothOrders_ZeroAndCustomTax() public {
        _quoteCase(WNVDAX, true, 0, "NvdaLow", "NVDL");
        _quoteCase(WNVDAX, false, 300, "NvdaHigh", "NVDH");
    }

    function test_Fork_WTSLAX_BothOrders_ZeroAndCustomTax() public {
        _quoteCase(WTSLAX, true, 100, "TslaLow", "TSLL");
        _quoteCase(WTSLAX, false, 0, "TslaHigh", "TSLH");
    }

    function test_Fork_OKB_CustomTaxBuySellBack() public {
        _okbTaxCase(true, 200);
        _okbTaxCase(false, 0);
    }

    function test_Fork_TaxAboveFivePercentReverts() public {
        bytes32 salt = _salt(true, USDC, trader, "Tax", "TAX");
        vm.prank(trader);
        vm.expectRevert(DirectLaunchFactory.TaxTooHigh.selector);
        factory.launchQuoted{value: 0.01 ether}("Tax", "TAX", "m", feeRecipient, 0, salt, 0, USDC, 501, 0);
    }

    function test_Fork_TaxIsImmutable() public {
        address token = _launchQuoted(trader, true, USDC, 250, "Imm", "IMM", 250);
        assertEq(factory.extraTaxBpsOf(token), 250);
        (bool ownerOk,) = address(factory).call(abi.encodeWithSignature("setExtraTaxBps(address,uint16)", token, 0));
        (bool pauseOk,) = address(token).call(abi.encodeWithSignature("pause()"));
        (bool mintOk,) = address(token).call(abi.encodeWithSignature("mint(address,uint256)", trader, 1));
        assertFalse(ownerOk || pauseOk || mintOk);
        assertEq(factory.extraTaxBpsOf(token), 250);
        DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
        assertEq(info.extraTaxBps, 250);
    }

    function test_Fork_QuoteFeeSplitLosesZeroUnits() public {
        address token = _launchQuoted(trader, true, USDC, 0, "Fee", "FEE", 0);
        _fundQuote(trader, USDC, 50_000_000);
        _buyQuote(trader, token, USDC, 20_000_000);
        uint256 bought = LaunchpadToken(token).balanceOf(trader);
        _sellQuote(trader, token, USDC, bought);

        DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
        locker.collectFees(info.positionId);
        uint256 creatorShare = feeRouter.creatorFeesQuote(feeRecipient, USDC);
        uint256 treasuryShare = feeRouter.treasuryFeesQuote(USDC);
        uint256 buybackShare = feeRouter.pendingBuybackQuote(USDC);
        uint256 total = creatorShare + treasuryShare + buybackShare;
        assertGt(total, 0);
        assertEq(treasuryShare, (total * 1000) / 10_000);
        assertEq(buybackShare, (total * 2000) / 10_000);
        assertEq(creatorShare, total - treasuryShare - buybackShare);
        assertEq(IERC20(USDC).balanceOf(address(feeRouter)), total);

        vm.prank(feeRecipient);
        feeRouter.claimCreatorFeesQuote(USDC);
        vm.prank(treasury);
        feeRouter.claimTreasuryFeesQuote(USDC);
        assertEq(feeRouter.pendingBuybackQuote(USDC), buybackShare);
        assertEq(IERC20(USDC).balanceOf(address(feeRouter)), buybackShare);
    }

    function _quoteCase(address quote, bool tokenBelow, uint16 taxBps, string memory name, string memory symbol) internal {
        address token = _launchQuoted(trader, tokenBelow, quote, taxBps, name, symbol, taxBps);
        if (tokenBelow) assertLt(uint160(token), uint160(quote));
        else assertGt(uint160(token), uint160(quote));
        assertEq(factory.quoteOf(token), quote);
        assertEq(factory.extraTaxBpsOf(token), taxBps);

        uint256 buyAmount = quote == USDC ? 25_000_000 : 2e16;
        _fundQuote(trader, quote, buyAmount * 4);

        if (taxBps == 0) {
            _buyQuote(trader, token, quote, buyAmount);
        } else {
            vm.startPrank(trader);
            IERC20(quote).approve(address(taxRouter), buyAmount);
            taxRouter.buyWithQuote(token, buyAmount, 1);
            vm.stopPrank();
        }
        uint256 bought = LaunchpadToken(token).balanceOf(trader);
        assertGt(bought, 0);

        uint256 quoteBefore = IERC20(quote).balanceOf(trader);
        if (taxBps == 0) {
            _sellQuote(trader, token, quote, bought);
        } else {
            vm.startPrank(trader);
            IERC20(token).approve(address(taxRouter), bought);
            taxRouter.sellForQuote(token, bought, 1);
            vm.stopPrank();
        }
        assertEq(LaunchpadToken(token).balanceOf(trader), 0);
        assertGt(IERC20(quote).balanceOf(trader), quoteBefore);

        // Direct Uniswap sell-back still works because the token has no transfer tax.
        _buyQuote(trader, token, quote, buyAmount);
        uint256 again = LaunchpadToken(token).balanceOf(trader);
        _sellQuote(trader, token, quote, again);
        assertEq(LaunchpadToken(token).balanceOf(trader), 0);

        console2.log("quote", quote);
        console2.log("token", token);
        console2.log("taxBps", taxBps);
        console2.log("tokenBelow", tokenBelow);
    }

    function _okbTaxCase(bool tokenBelow, uint16 taxBps) internal {
        bytes32 salt = _salt(tokenBelow, WOKB, trader, tokenBelow ? "OkbL" : "OkbH", tokenBelow ? "OKL" : "OKH");
        vm.prank(trader);
        (address token,,) = factory.launchQuoted{value: 0.01 ether}(
            tokenBelow ? "OkbL" : "OkbH", tokenBelow ? "OKL" : "OKH", "m", feeRecipient, 0, salt, 0, WOKB, taxBps, 0
        );
        vm.prank(trader);
        taxRouter.buyWithOkb{value: 0.2 ether}(token, 1);
        uint256 bought = LaunchpadToken(token).balanceOf(trader);
        assertGt(bought, 0);
        uint256 okbBefore = trader.balance;
        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), bought);
        taxRouter.sellForQuote(token, bought, 1);
        vm.stopPrank();
        assertEq(LaunchpadToken(token).balanceOf(trader), 0);
        assertGt(trader.balance, okbBefore);
    }

    function _launchQuoted(
        address creator,
        bool tokenBelow,
        address quote,
        uint16 taxBps,
        string memory name,
        string memory symbol,
        uint16 storedTax
    ) internal returns (address token) {
        bytes32 salt = _salt(tokenBelow, quote, creator, name, symbol);
        vm.prank(creator);
        (token,,) = factory.launchQuoted{value: 0.01 ether}(name, symbol, "m", feeRecipient, 0, salt, 0, quote, taxBps, 0);
        assertEq(factory.extraTaxBpsOf(token), storedTax);
    }

    function _salt(bool tokenBelow, address quote, address creator, string memory name, string memory symbol)
        internal
        view
        returns (bytes32)
    {
        for (uint256 i = 1; i < 800; i++) {
            bytes32 salt = bytes32(i);
            address predicted = factory.predictToken(creator, name, symbol, salt);
            if (tokenBelow && predicted < quote) return salt;
            if (!tokenBelow && predicted > quote) return salt;
        }
        revert("salt");
    }

    function _fundQuote(address who, address quote, uint256 amount) internal {
        deal(quote, who, amount);
        if (IERC20(quote).balanceOf(who) >= amount) return;
        // ERC-4626 wrappers may ignore stdstore. Buy the quote through a live hop.
        vm.startPrank(who);
        IWOKB(WOKB).deposit{value: 5 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 5 ether);
        if (quote == WTSLAX) {
            _swap(who, WOKB, USDC, 500, 5 ether);
            uint256 usdcBal = IERC20(USDC).balanceOf(who);
            IERC20(USDC).approve(SWAP_ROUTER, usdcBal);
            _swap(who, USDC, WTSLAX, 500, usdcBal);
        } else if (quote == WNVDAX) {
            _swap(who, WOKB, USDG, 500, 5 ether);
            uint256 usdgBal = IERC20(USDG).balanceOf(who);
            IERC20(USDG).approve(SWAP_ROUTER, usdgBal);
            _swap(who, USDG, WNVDAX, 500, usdgBal);
        } else if (quote == USDC) {
            _swap(who, WOKB, USDC, 500, 5 ether);
        }
        vm.stopPrank();
        require(IERC20(quote).balanceOf(who) > 0, "quote fund");
    }

    function _buyQuote(address who, address token, address quote, uint256 amount) internal {
        vm.startPrank(who);
        IERC20(quote).approve(SWAP_ROUTER, amount);
        _swap(who, quote, token, 10_000, amount);
        vm.stopPrank();
    }

    function _sellQuote(address who, address token, address quote, uint256 amount) internal {
        vm.startPrank(who);
        IERC20(token).approve(SWAP_ROUTER, amount);
        _swap(who, token, quote, 10_000, amount);
        vm.stopPrank();
    }

    function _swap(address recipient, address tokenIn, address tokenOut, uint24 fee, uint256 amountIn) internal {
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: recipient,
                amountIn: amountIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
    }
}
