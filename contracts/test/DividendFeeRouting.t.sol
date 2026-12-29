// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {IHolderDividendFactory} from "../src/interfaces/IHolderDividendFactory.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Tests for creator extra-tax routing to HolderDividendPool in a single reward asset,
///         atomic dividend-pool-only LP fee collection, and non-regression of non-dividend tokens.
contract DividendFeeRoutingTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal usdc;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal creator = address(0xC0FFEE);
    address internal trader = address(0xB0B);
    address internal outsider = address(0xBAD);

    function setUp() public virtual {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb),
            address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usdc), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.deal(creator, 100 ether);
        vm.deal(trader, 500 ether);
        vm.deal(address(wokb), 2_000 ether);
    }

    function _launchDividendWokb(uint16 taxBps, bytes32 salt)
        internal
        returns (address token, uint256 posId, address divPool)
    {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivOKB", "DOKB", "ipfs://dokb", address(divFactory), 0, salt, 0, address(wokb), taxBps, 0
        );
        divPool = divFactory.poolOf(token);
        assertEq(factory.feeRecipientOf(token), divPool);
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
    }

    function _launchDividendUsdc(uint16 taxBps, bytes32 salt)
        internal
        returns (address token, uint256 posId, address divPool)
    {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "DivUSDC", "DUSDC", "ipfs://dusdc", address(divFactory), 0, salt, 0, address(usdc), taxBps, 0
        );
        divPool = divFactory.poolOf(token);
        assertEq(factory.feeRecipientOf(token), divPool);
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
        usdc.mint(address(swapRouter), 10_000_000e6);
    }

    function _launchNonDividendWokb(uint16 taxBps, bytes32 salt) internal returns (address token, uint256 posId) {
        vm.prank(creator);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "StdOKB", "SOKB", "ipfs://sokb", creator, 0, salt, 0, address(wokb), taxBps, 0
        );
        assertEq(factory.feeRecipientOf(token), creator);
        npm.seedRouter(token, address(swapRouter), 200_000_000 ether);
    }

    function _accrueQuoteAndTokenFees(
        address token,
        uint256 posId,
        address quote,
        uint128 quoteFeeAmt,
        uint128 tokenFeeAmt
    ) internal {
        if (quote == address(wokb)) {
            vm.deal(address(this), address(this).balance + uint256(quoteFeeAmt) + 50 ether);
            wokb.deposit{value: uint256(quoteFeeAmt) + 50 ether}();
            wokb.transfer(address(npm), quoteFeeAmt);
            wokb.transfer(address(swapRouter), 50 ether);
        } else {
            MockQuoteERC20(quote).mint(address(npm), quoteFeeAmt);
            MockQuoteERC20(quote).mint(address(swapRouter), 500_000e6);
        }
        if (tokenFeeAmt > 0) {
            npm.seedRouter(token, address(npm), tokenFeeAmt);
        }
        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, tokenFeeAmt, quoteFeeAmt);
        } else {
            npm.accrueFees(posId, quoteFeeAmt, tokenFeeAmt);
        }
    }

    function test_ExtraTax_WokbDividendToken_Routes100PctCreatorShareInNativeOkb() public {
        (address token,, address divPool) = _launchDividendWokb(300, bytes32("tax-okb"));

        // Buy with OKB through TaxRouter
        uint256 buyIn = 10 ether;
        uint256 expectedBuyTax = (buyIn * 300) / 10_000;
        vm.prank(trader);
        uint256 bought = taxRouter.buyWithOkb{value: buyIn}(token, 1);
        assertGt(bought, 0);

        (uint256 cBuy, uint256 tBuy, uint256 bBuy) = feeRouter.previewSplit(expectedBuyTax);
        assertEq(feeRouter.creatorFees(divPool), cBuy);
        assertEq(feeRouter.creatorFees(creator), 0);
        assertEq(feeRouter.treasuryFees(), tBuy);
        assertEq(feeRouter.pendingBuybackOKB(), bBuy);

        // Sell through TaxRouter
        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), bought);
        uint256 okbOut = taxRouter.sellForQuote(token, bought, 1);
        vm.stopPrank();
        assertGt(okbOut, 0);

        uint256 rawOut = bought / 10_000; // MockSwapRouter rate
        uint256 expectedSellTax = (rawOut * 300) / 10_000;
        (uint256 cSell, uint256 tSell, uint256 bSell) = feeRouter.previewSplit(expectedSellTax);

        assertEq(feeRouter.creatorFees(divPool), cBuy + cSell);
        assertEq(feeRouter.creatorFeesQuote(divPool, address(wokb)), 0);
        assertEq(feeRouter.treasuryFees(), tBuy + tSell);
        assertEq(feeRouter.pendingBuybackOKB(), bBuy + bSell);
    }

    function test_ExtraTax_UsdcDividendToken_Routes100PctCreatorShareInUsdc() public {
        (address token,, address divPool) = _launchDividendUsdc(400, bytes32("tax-usdc"));

        uint256 buyIn = 5_000e6;
        usdc.mint(trader, buyIn);

        vm.startPrank(trader);
        usdc.approve(address(taxRouter), buyIn);
        uint256 bought = taxRouter.buyWithQuote(token, buyIn, 1);
        vm.stopPrank();
        assertGt(bought, 0);

        uint256 expectedBuyTax = (buyIn * 400) / 10_000;
        (uint256 cBuy, uint256 tBuy, uint256 bBuy) = feeRouter.previewSplit(expectedBuyTax);
        assertEq(feeRouter.creatorFeesQuote(divPool, address(usdc)), cBuy);
        assertEq(feeRouter.creatorFees(divPool), 0);
        assertEq(feeRouter.creatorFeesQuote(creator, address(usdc)), 0);
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), tBuy);
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)), bBuy);

        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), bought);
        uint256 usdcOut = taxRouter.sellForQuote(token, bought, 1);
        vm.stopPrank();
        assertGt(usdcOut, 0);

        uint256 rawOut = bought / 10_000;
        uint256 expectedSellTax = (rawOut * 400) / 10_000;
        (uint256 cSell, uint256 tSell, uint256 bSell) = feeRouter.previewSplit(expectedSellTax);

        assertEq(feeRouter.creatorFeesQuote(divPool, address(usdc)), cBuy + cSell);
        assertEq(feeRouter.creatorFees(divPool), 0);
        assertEq(feeRouter.treasuryFeesQuote(address(usdc)), tBuy + tSell);
        assertEq(feeRouter.pendingBuybackQuote(address(usdc)), bBuy + bSell);
    }

    function test_LpLocker_DividendToken_BlocksEarlyOutsiderAndCreatorCollection() public {
        (address token, uint256 posId, address divPool) = _launchDividendWokb(200, bytes32("lock-okb"));
        _accrueQuoteAndTokenFees(token, posId, address(wokb), 2 ether, 0);

        // Outsider blocked on all 4 collect entry points
        vm.startPrank(outsider);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFees(posId);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFees(posId, 0);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFeesForToken(token);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFeesForToken(token, 0);
        vm.stopPrank();

        // Creator and owner are also blocked from premature collectFees on a dividend token
        vm.prank(creator);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFeesForToken(token);

        vm.prank(owner);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFeesForToken(token);

        // Dividend pool collects atomically and receives 70% creator share
        vm.prank(divPool);
        uint256 routed = locker.collectFeesForToken(token);
        assertEq(routed, 2 ether);
        (uint256 cShare,,) = feeRouter.previewSplit(2 ether);
        assertEq(feeRouter.creatorFees(divPool), cShare);

        // Second collect with 0 fees reverts NothingToCollect (pool wraps in try/catch)
        vm.prank(divPool);
        vm.expectRevert(LpLocker.NothingToCollect.selector);
        locker.collectFeesForToken(token);
    }

    function test_LpLocker_And_TaxRouter_CombinedClaimInSingleAsset_WokbAndUsdc() public {
        // 1) WOKB pair: TaxRouter + LpLocker both land in native OKB slot
        (address wTok, uint256 wPos, address wPool) = _launchDividendWokb(250, bytes32("combo-okb"));
        vm.prank(trader);
        taxRouter.buyWithOkb{value: 4 ether}(wTok, 1);
        uint256 taxOkb = (4 ether * 250) / 10_000;
        (uint256 cTaxOkb,,) = feeRouter.previewSplit(taxOkb);

        _accrueQuoteAndTokenFees(wTok, wPos, address(wokb), 3 ether, 0);
        (uint256 cLpOkb,,) = feeRouter.previewSplit(3 ether);

        uint256 poolBalBefore = wPool.balance;
        vm.startPrank(wPool);
        locker.collectFeesForToken(wTok);
        feeRouter.claimCreatorFees();
        vm.stopPrank();
        assertEq(wPool.balance - poolBalBefore, cTaxOkb + cLpOkb);
        assertEq(feeRouter.creatorFees(wPool), 0);

        // 2) USDC pair: TaxRouter + LpLocker both land in USDC ERC-20 slot
        (address uTok, uint256 uPos, address uPool) = _launchDividendUsdc(300, bytes32("combo-usdc"));
        usdc.mint(trader, 2_000e6);
        vm.startPrank(trader);
        usdc.approve(address(taxRouter), 2_000e6);
        taxRouter.buyWithQuote(uTok, 2_000e6, 1);
        vm.stopPrank();
        uint256 taxUsdc = (2_000e6 * 300) / 10_000;
        (uint256 cTaxUsdc,,) = feeRouter.previewSplit(taxUsdc);

        _accrueQuoteAndTokenFees(uTok, uPos, address(usdc), 1_000e6, 0);
        (uint256 cLpUsdc,,) = feeRouter.previewSplit(1_000e6);

        uint256 uBalBefore = usdc.balanceOf(uPool);
        vm.startPrank(uPool);
        locker.collectFeesForToken(uTok);
        feeRouter.claimCreatorFeesQuote(address(usdc));
        vm.stopPrank();
        assertEq(usdc.balanceOf(uPool) - uBalBefore, cTaxUsdc + cLpUsdc);
        assertEq(feeRouter.creatorFeesQuote(uPool, address(usdc)), 0);
    }

    function test_NonDividendToken_UnaffectedEvenIfStrayPoolDeployed() public {
        (address token, uint256 posId) = _launchNonDividendWokb(200, bytes32("std-tok"));

        // Outsider cannot even deploy a stray HolderDividendPool clone for a non-dividend token (onlyLaunchFactory)
        address v3PoolAddr = v3Factory.getPool(token, address(wokb), 10_000);
        vm.prank(outsider);
        vm.expectRevert(IHolderDividendFactory.OnlyLaunchFactory.selector);
        divFactory.deployPoolForLaunch(token, v3PoolAddr, address(wokb));
        address strayPool = divFactory.predictPool(token);
        assertEq(divFactory.poolOf(token), address(0));

        // Outsider can still collect LP fees permissionlessly
        _accrueQuoteAndTokenFees(token, posId, address(wokb), 1 ether, 50_000 ether);
        vm.prank(outsider);
        uint256 routed = locker.collectFeesForToken(token);
        assertEq(routed, 1 ether);
        assertEq(locker.pendingTokenFees(token), 50_000 ether);

        // Creator can still swapPendingTokenFees on a non-dividend token once TWAP is available
        MockV3Pool pool = MockV3Pool(v3Factory.getPool(token, address(wokb), 10_000));
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        pool.setTwapWithAge(fairTick, 180);

        vm.prank(creator);
        uint256 swappedOut = locker.swapPendingTokenFees(token, 50_000 ether, 1);
        assertEq(swappedOut, 5 ether);

        // TaxRouter still credits creator, not strayPool
        vm.prank(trader);
        taxRouter.buyWithOkb{value: 1 ether}(token, 1);
        assertEq(feeRouter.creatorFees(strayPool), 0);
        assertGt(feeRouter.creatorFees(creator), 0);
    }

    function testFuzz_ExtraTax_ConservesSplitAndRoutesToDividendPool(uint16 taxBps, uint96 buyAmount) public {
        taxBps = uint16(bound(taxBps, 1, 500));
        uint256 buy = bound(uint256(buyAmount), 0.01 ether, 20 ether);

        (address token,, address divPool) = _launchDividendWokb(taxBps, keccak256(abi.encode(taxBps, buy)));

        uint256 tBefore = feeRouter.treasuryFees();
        uint256 bBefore = feeRouter.pendingBuybackOKB();

        vm.prank(trader);
        taxRouter.buyWithOkb{value: buy}(token, 1);

        uint256 expectedTax = (buy * taxBps) / 10_000;
        (uint256 cShare, uint256 tShare, uint256 bShare) = feeRouter.previewSplit(expectedTax);

        assertEq(feeRouter.creatorFees(divPool), cShare);
        assertEq(feeRouter.treasuryFees() - tBefore, tShare);
        assertEq(feeRouter.pendingBuybackOKB() - bBefore, bShare);
        assertEq(cShare + tShare + bShare, expectedTax);
    }
}
