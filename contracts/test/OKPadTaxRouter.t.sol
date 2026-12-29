// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Tax cap, immutable extra-tax bps, and TaxRouter buy/sell routing.
contract OKPadTaxRouterTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal creator = address(0xC0FFEE);
    address internal trader = address(0xB0B);

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        quote = new MockQuoteERC20("USD Quote", "USDQ", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.deal(creator, 100 ether);
        vm.deal(trader, 100 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _launchWokb(uint16 taxBps, bytes32 salt) internal returns (address token) {
        vm.prank(creator);
        (token,,) = factory.launchQuoted{value: 0.01 ether}(
            "Tax Token", "TAX", "ipfs://tax", creator, 0, salt, 0, address(wokb), taxBps, 0
        );
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
    }

    function _launchQuote(uint16 taxBps, bytes32 salt) internal returns (address token) {
        vm.prank(creator);
        (token,,) = factory.launchQuoted{value: 0.01 ether}(
            "Quote Tax", "QTAX", "ipfs://qtax", creator, 0, salt, 0, address(quote), taxBps, 0
        );
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
        quote.mint(address(swapRouter), 1_000_000e6);
    }

    function test_TaxCapRejectsAbove500BpsAndAccepts500() public {
        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.TaxTooHigh.selector);
        factory.launchQuoted{value: 0.01 ether}(
            "Too High", "HIGH", "", creator, 0, bytes32(uint256(1)), 0, address(wokb), 501, 0
        );

        address token = _launchWokb(500, bytes32(uint256(2)));
        assertEq(factory.extraTaxBpsOf(token), 500);
        assertEq(factory.MAX_EXTRA_TAX_BPS(), 500);
    }

    function test_ExtraTaxBpsIsImmutableAfterLaunch() public {
        address token = _launchWokb(300, bytes32(uint256(3)));
        assertEq(factory.extraTaxBpsOf(token), 300);

        (bool setOk,) = address(factory).call(abi.encodeWithSignature("setExtraTaxBps(address,uint16)", token, 0));
        (bool setOk2,) =
            address(factory).call(abi.encodeWithSignature("setExtraTaxBpsOf(address,uint16)", token, 100));
        assertFalse(setOk);
        assertFalse(setOk2);
        assertEq(factory.extraTaxBpsOf(token), 300);

        // A later launch cannot rewrite an earlier token's stored tax.
        address other = _launchWokb(100, bytes32(uint256(4)));
        assertEq(factory.extraTaxBpsOf(other), 100);
        assertEq(factory.extraTaxBpsOf(token), 300);
    }

    function test_BuyWithOkbRoutesImmutableTaxThroughFeeRouter() public {
        address token = _launchWokb(200, bytes32(uint256(5)));
        uint256 buy = 1 ether;
        uint256 tax = (buy * 200) / 10_000;

        vm.prank(trader);
        uint256 tokensOut = taxRouter.buyWithOkb{value: buy}(token, 1);
        assertGt(tokensOut, 0);
        assertEq(IERC20(token).balanceOf(trader), tokensOut);

        (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare) = feeRouter.previewSplit(tax);
        assertEq(feeRouter.creatorFees(creator), creatorShare);
        assertEq(feeRouter.treasuryFees(), treasuryShare);
        assertEq(feeRouter.pendingBuybackOKB(), buybackShare);
        assertEq(creatorShare + treasuryShare + buybackShare, tax);
    }

    function test_SellForQuoteRoutesTaxAndPaysSellerTheRemainder() public {
        address token = _launchWokb(300, bytes32(uint256(6)));

        vm.prank(trader);
        uint256 bought = taxRouter.buyWithOkb{value: 1 ether}(token, 1);
        uint256 sellAmount = bought / 2;
        assertGt(sellAmount, 10_000);

        uint256 expectedRaw = sellAmount / 10_000;
        uint256 expectedTax = (expectedRaw * 300) / 10_000;
        uint256 expectedOut = expectedRaw - expectedTax;

        uint256 traderBefore = trader.balance;
        uint256 pendingBefore = feeRouter.pendingBuybackOKB();

        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), sellAmount);
        uint256 quoteOut = taxRouter.sellForQuote(token, sellAmount, 1);
        vm.stopPrank();

        assertEq(quoteOut, expectedOut);
        assertEq(trader.balance - traderBefore, expectedOut);

        (, , uint256 buybackShare) = feeRouter.previewSplit(expectedTax);
        assertEq(feeRouter.pendingBuybackOKB() - pendingBefore, buybackShare);
        assertEq(LaunchpadToken(token).balanceOf(address(taxRouter)), 0);
    }

    function test_QuoteBuyAndSellRouteErc20Tax() public {
        address token = _launchQuote(100, bytes32(uint256(7)));
        uint256 quoteIn = 1_000e6;
        quote.mint(trader, quoteIn);

        vm.startPrank(trader);
        quote.approve(address(taxRouter), quoteIn);
        uint256 bought = taxRouter.buyWithQuote(token, quoteIn, 1);
        vm.stopPrank();
        assertGt(bought, 0);

        uint256 tax = (quoteIn * 100) / 10_000;
        (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare) = feeRouter.previewSplit(tax);
        assertEq(feeRouter.creatorFeesQuote(creator, address(quote)), creatorShare);
        assertEq(feeRouter.treasuryFeesQuote(address(quote)), treasuryShare);
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), buybackShare);

        uint256 sellAmount = bought / 2;
        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), sellAmount);
        uint256 quoteOut = taxRouter.sellForQuote(token, sellAmount, 1);
        vm.stopPrank();
        assertGt(quoteOut, 0);
        assertEq(quote.balanceOf(trader), quoteOut);
    }

    function test_ZeroAmountAndWrongNativeQuoteRevert() public {
        address token = _launchWokb(0, bytes32(uint256(8)));
        vm.prank(trader);
        vm.expectRevert(TaxRouter.ZeroAmount.selector);
        taxRouter.buyWithOkb{value: 0}(token, 0);

        address quoted = _launchQuote(0, bytes32(uint256(9)));
        vm.prank(trader);
        vm.expectRevert(TaxRouter.NativeMismatch.selector);
        taxRouter.buyWithOkb{value: 1 ether}(quoted, 0);
    }
}
