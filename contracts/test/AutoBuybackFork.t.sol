// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DeployMainnet} from "../script/DeployMainnet.s.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @title AutoBuybackForkTest
/// @notice Live X Layer Mainnet (196) fork verification of permissionless TWAP-guarded
///         automatic buyback-and-burn, partial fills via sqrtPriceLimitX96, sandwich defense,
///         and permissionless ERC-20 quote conversion.
contract AutoBuybackForkTest is Test, DeployMainnet {
    address internal constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal owner = makeAddr("abOwner");
    address internal creator = makeAddr("abCreator");
    address internal trader = makeAddr("abTrader");
    address internal keeper = makeAddr("abKeeper");
    address internal attacker = makeAddr("abAttacker");

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    modifier onlyMainnetFork() {
        if (block.chainid != MAINNET_CHAIN_ID) return;
        _;
    }

    function setUp() public {
        if (block.chainid != MAINNET_CHAIN_ID) return;

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, TREASURY, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        divFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), SWAP_ROUTER, NPM, V3_FACTORY, WOKB
        );
        divFactory.setTaxRouter(address(taxRouter));

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        _configureQuotes(factory);
        vm.stopPrank();

        vm.deal(owner, 100 ether);
        vm.deal(creator, 100 ether);
        vm.deal(trader, 500 ether);
        vm.deal(keeper, 1 ether);
        vm.deal(attacker, 500 ether);
    }

    function _buyToken(address who, address token, uint256 okbAmount) internal returns (uint256 out) {
        vm.startPrank(who);
        IWOKB(WOKB).deposit{value: okbAmount}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbAmount);
        out = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: who,
                amountIn: okbAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    function _launchAndBuild30MinTwap(bytes32 salt, uint8 preset) internal returns (address mainToken, uint256 posId) {
        vm.prank(creator);
        (mainToken, posId,) = factory.launch{value: 5.01 ether}(
            "OKPad Main", "OKPAD", "", creator, preset, salt, 1
        );

        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        address pool = IUniswapV3Factory(V3_FACTORY).getPool(WOKB, mainToken, 10_000);
        (,,,, uint16 cardNext,,) = IUniswapV3Pool(pool).slot0();
        assertGe(cardNext, feeRouter.DEFAULT_ORACLE_CARDINALITY(), "oracle cardinality expanded to >= 600");

        // Top up oracle to full 30m coverage on 1s blocks (2000 slots) permissionlessly as keeper
        vm.prank(keeper);
        feeRouter.growMainPoolOracle(1300);
        vm.prank(keeper);
        feeRouter.growMainPoolOracle(feeRouter.TARGET_ORACLE_CARDINALITY());
        (,,,, cardNext,,) = IUniswapV3Pool(pool).slot0();
        assertGe(cardNext, 2000, "oracle cardinality topped up to 2000");

        // Perform small swaps spaced across 35 minutes so real V3 oracle has > 30m history
        for (uint256 i = 0; i < 7; i++) {
            vm.warp(block.timestamp + 300);
            vm.roll(block.number + 150);
            _buyToken(trader, mainToken, 0.05 ether);
        }
    }

    function test_Fork_AutoBuyback_FullLifecycleAndExecutionQuality() public onlyMainnetFork {
        (address mainToken, uint256 posId) = _launchAndBuild30MinTwap(keccak256("ab-fork-1"), 1);

        // Collect real trading fees + add a realistic fee batch so pendingBuybackOKB >= 0.05 OKB
        locker.collectFees(posId);
        vm.deal(address(locker), 5 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 5 ether}(mainToken, creator); // +1.0 OKB pending

        uint256 pendingBefore = feeRouter.pendingBuybackOKB();
        assertGe(pendingBefore, 1 ether);

        (bool ready, uint256 clip,) = feeRouter.canPokeBuyback();
        assertTrue(ready, "canPokeBuyback should be ready after 30m TWAP");
        assertEq(clip, 0.05 ether);

        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        uint256 keeperBefore = keeper.balance;

        vm.prank(keeper);
        (uint256 okbSpent, uint256 tokensBurned, uint256 reward) = feeRouter.pokeBuyback();

        console2.log("Fork normal pokeBuyback okbSpent:", okbSpent);
        console2.log("Fork normal pokeBuyback tokensBurned:", tokensBurned);
        console2.log("Fork normal pokeBuyback callerReward:", reward);

        assertGt(okbSpent, 0);
        assertGt(tokensBurned, 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore, "totalSupply must remain 1B");
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + tokensBurned);
        assertEq(keeper.balance, keeperBefore + reward);
        assertEq(feeRouter.pendingBuybackOKB(), pendingBefore - okbSpent - reward);
    }

    function test_Fork_AutoBuyback_PartialFillAndSandwichDefenseOnLiveV3() public onlyMainnetFork {
        (address mainToken,) = _launchAndBuild30MinTwap(keccak256("ab-fork-2"), 0);

        // Route a huge fee so paced clip is ~5 OKB (more than a preset-0 pool can absorb within 3% of TWAP!)
        vm.deal(address(locker), 12_000 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 12_000 ether}(mainToken, creator); // 2,400 OKB pending -> clip = 2400/480 = 5 OKB

        uint256 clip = feeRouter.nextBuybackAmount();
        assertEq(clip, 5 ether);

        // 1. Live Uniswap V3 partial fill: 5 OKB clip exceeds the 3% TWAP band on preset-0 pool,
        //    so SwapRouter02 stops right at sqrtPriceLimitX96 and returns unspent OKB to pendingBuybackOKB!
        uint256 pendingBefore = feeRouter.pendingBuybackOKB();
        uint256 ethBefore = address(feeRouter).balance;

        vm.prank(keeper);
        (uint256 okbSpent, uint256 tokensBurned, uint256 reward) = feeRouter.pokeBuyback();

        console2.log("Fork partial-fill targetClip:", clip);
        console2.log("Fork partial-fill okbSpent:", okbSpent);
        console2.log("Fork partial-fill unspentCarriedOver:", clip - okbSpent - reward);
        console2.log("Fork partial-fill tokensBurned:", tokensBurned);

        assertGt(okbSpent, 0);
        assertLt(okbSpent, clip, "should partially fill up to 3% sqrtPriceLimitX96");
        assertGt(tokensBurned, 0);
        assertEq(feeRouter.pendingBuybackOKB(), pendingBefore - okbSpent - reward);
        assertEq(address(feeRouter).balance, ethBefore - okbSpent - reward);

        // 2. Sandwich attack after cooldown: attacker front-runs live V3 pool by >3%
        vm.warp(block.timestamp + 15 minutes);
        vm.roll(block.number + 450);

        _buyToken(attacker, mainToken, 20 ether); // pushes live spot well beyond 3% of 30m TWAP

        vm.prank(attacker);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        feeRouter.pokeBuyback();
    }

    function test_Fork_ConvertQuoteToBuyback_LiveUsdcPool() public onlyMainnetFork {
        (address mainToken,) = _launchAndBuild30MinTwap(keccak256("ab-fork-3"), 0);
        assertTrue(mainToken != address(0));

        // Launch a USDC-quoted token and route 200 USDC -> 40 USDC pendingBuybackQuote
        vm.prank(creator);
        (address usdcTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "USD Meme", "USDM", "", creator, 0, keccak256("ab-fork-usdc"), 0, USDC, 0, 0
        );
        deal(USDC, address(locker), 200e6);
        vm.startPrank(address(locker));
        IERC20(USDC).approve(address(feeRouter), 200e6);
        feeRouter.routeFeeToken(usdcTok, creator, USDC, 200e6);
        vm.stopPrank();
        assertEq(feeRouter.pendingBuybackQuote(USDC), 40e6);

        vm.prank(owner);
        feeRouter.setQuoteConversionRoute(USDC, 500, address(0), 0, 50, 5e6, 2_500e6);

        uint256 pendingOkbBefore = feeRouter.pendingBuybackOKB();
        vm.prank(keeper);
        (uint256 quoteSpent, uint256 okbAdded, uint256 reward) = feeRouter.convertQuoteToBuyback(USDC);

        console2.log("Fork USDC convert quoteSpent:", quoteSpent);
        console2.log("Fork USDC convert okbAdded:", okbAdded);
        console2.log("Fork USDC convert callerReward:", reward);

        assertGt(quoteSpent, 0);
        assertGt(okbAdded, 0);
        assertEq(feeRouter.pendingBuybackOKB(), pendingOkbBefore + okbAdded);
        assertEq(feeRouter.pendingBuybackQuote(USDC), 40e6 - quoteSpent);
    }

    /// @notice Verifies automatic buyback-and-burn on a dividend-enabled main token:
    ///         transfer hooks fire cleanly during SwapRouter02 -> FeeRouter -> 0xdead burn,
    ///         neither FeeRouter nor 0xdead accrue dividend weight/rewards, and the buyback
    ///         swap's own 1% LP fee flows back into the dividend round for real holders.
    function test_Fork_AutoBuyback_DividendEnabledMainToken() public onlyMainnetFork {
        // 1. Launch mainToken with automatic holder dividends enabled
        vm.prank(creator);
        (address mainToken,, uint256 creatorBought) = factory.launch{value: 5.01 ether}(
            "OKPad Div Main", "OKDIV", "ipfs://okdiv", address(divFactory), 1, keccak256("ab-fork-div-main"), 1
        );
        assertGt(creatorBought, 0);

        HolderDividendPool divPool = HolderDividendPool(payable(divFactory.poolOf(mainToken)));
        assertEq(factory.feeRecipientOf(mainToken), address(divPool), "dividend pool attached");
        assertTrue(divPool.isExcluded(address(feeRouter)), "FeeRouter excluded from dividends");
        assertTrue(divPool.isExcluded(feeRouter.BURN_ADDRESS()), "0xdead excluded from dividends");

        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        // 2. Build >30 min TWAP history on the real V3 pool
        for (uint256 i = 0; i < 7; i++) {
            vm.warp(vm.getBlockTimestamp() + 300);
            vm.roll(vm.getBlockNumber() + 150);
            _buyToken(trader, mainToken, 0.2 ether);
        }

        // 3. Accrue buyback reserve (e.g. from ecosystem fees) and execute permissionless pokeBuyback
        vm.deal(address(locker), 5 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 5 ether}(mainToken, address(divPool)); // +1.0 OKB buyback reserve

        uint256 eligibleBefore = divPool.totalEligibleSupply();
        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());

        vm.prank(keeper);
        (uint256 okbSpent, uint256 tokensBurned, uint256 reward) = feeRouter.pokeBuyback();

        console2.log("Fork dividend-main pokeBuyback okbSpent:", okbSpent);
        console2.log("Fork dividend-main pokeBuyback tokensBurned:", tokensBurned);
        console2.log("Fork dividend-main pokeBuyback callerReward:", reward);

        assertGt(okbSpent, 0);
        assertGt(tokensBurned, 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore, "totalSupply remains fixed 1B");
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + tokensBurned);
        assertEq(divPool.totalEligibleSupply(), eligibleBefore, "buyback burn to 0xdead must not inflate eligible supply");
        assertEq(divPool.eligibleBalance(address(feeRouter)), 0, "FeeRouter eligibleBalance == 0");
        assertEq(divPool.eligibleBalance(feeRouter.BURN_ADDRESS()), 0, "0xdead eligibleBalance == 0");

        // 4. Close dividend round atomically (collecting real LP fees including from buyback swap) and push payouts
        vm.warp(vm.getBlockTimestamp() + divPool.MIN_ROUND_DURATION());
        vm.roll(vm.getBlockNumber() + 150);
        uint256 synced = divPool.syncRewards();
        assertGt(synced, 0);
        assertEq(divPool.roundCount(), 1);
        assertEq(divPool.pendingRewards(feeRouter.BURN_ADDRESS()), 0, "0xdead earns 0 dividends");
        assertEq(divPool.pendingRewards(address(feeRouter)), 0, "FeeRouter earns 0 dividends");

        address[] memory holders = new address[](2);
        holders[0] = creator;
        holders[1] = trader;
        uint256 creatorBalBefore = creator.balance;
        uint256 traderBalBefore = trader.balance;

        vm.prank(keeper);
        (uint256 paidCount, uint256 totalPaid) = divPool.batchClaimFor(holders);
        assertEq(paidCount, 2, "both real holders paid");
        assertGt(totalPaid, 0);
        assertGt(creator.balance, creatorBalBefore);
        assertGt(trader.balance, traderBalBefore);
    }

    function test_Fork_ConvertQuoteToBuyback_LiveTwoHopXbtcAndWtslax() public onlyMainnetFork {
        (address mainToken,) = _launchAndBuild30MinTwap(keccak256("ab-fork-4"), 0);
        assertTrue(mainToken != address(0));

        address XBTC = 0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f;
        vm.startPrank(owner);
        feeRouter.setQuoteConversionRoute(USDC, 500, address(0), 0, 50, 5e6, 2_500e6);
        feeRouter.setQuoteConversionRoute(USDG, 500, address(0), 0, 50, 5e6, 2_500e6);
        feeRouter.setQuoteConversionRoute(XBTC, 500, USDG, 500, 100, 10_000, 3_000_000);
        feeRouter.setQuoteConversionRoute(0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171, 500, USDC, 500, 150, 0.012 ether, 4 ether);
        vm.stopPrank();
        address WTSLAX = 0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171;

        // 1. Live 2-hop: xBTC -> USDG(500) -> WOKB(500)
        vm.prank(creator);
        (address btcTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "BTC Meme", "BMEM", "", creator, 0, keccak256("ab-fork-xbtc"), 0, XBTC, 0, 0
        );
        // 0.005 xBTC fee -> 0.001 xBTC (100_000 sats) pending buyback (>= min 10_000 sats)
        deal(XBTC, address(locker), 500_000);
        vm.startPrank(address(locker));
        IERC20(XBTC).approve(address(feeRouter), 500_000);
        feeRouter.routeFeeToken(btcTok, creator, XBTC, 500_000);
        vm.stopPrank();

        uint256 usdgBefore = IERC20(USDG).balanceOf(address(feeRouter));
        uint256 okbBefore = feeRouter.pendingBuybackOKB();
        vm.prank(keeper);
        (uint256 btcSpent, uint256 okbFromBtc, uint256 rewardBtc) = feeRouter.convertQuoteToBuyback(XBTC);
        console2.log("Fork 2-hop xBTC->USDG->WOKB spent:", btcSpent, "okbAdded:", okbFromBtc);
        assertGt(btcSpent, 0);
        assertGt(okbFromBtc, 0);
        assertLe(rewardBtc, feeRouter.buybackCallerReward());
        assertEq(IERC20(USDG).balanceOf(address(feeRouter)), usdgBefore, "no stranded USDG");
        assertEq(feeRouter.pendingBuybackOKB(), okbBefore + okbFromBtc);

        // 2. Live 2-hop: wTSLAx -> USDC(500) -> WOKB(500)
        vm.prank(creator);
        (address tslaTok,,) = factory.launchQuoted{value: 0.01 ether}(
            "TSLA Meme", "TMEM", "", creator, 0, keccak256("ab-fork-tsla"), 0, WTSLAX, 0, 0
        );
        // 1 wTSLAx fee -> 0.2 wTSLAx pending buyback (>= min 0.012 wTSLAx)
        deal(WTSLAX, address(locker), 1 ether);
        vm.startPrank(address(locker));
        IERC20(WTSLAX).approve(address(feeRouter), 1 ether);
        feeRouter.routeFeeToken(tslaTok, creator, WTSLAX, 1 ether);
        vm.stopPrank();

        uint256 usdcBefore = IERC20(USDC).balanceOf(address(feeRouter));
        okbBefore = feeRouter.pendingBuybackOKB();
        vm.prank(keeper);
        (uint256 tslaSpent, uint256 okbFromTsla, uint256 rewardTsla) = feeRouter.convertQuoteToBuyback(WTSLAX);
        console2.log("Fork 2-hop wTSLAx->USDC->WOKB spent:", tslaSpent, "okbAdded:", okbFromTsla);
        assertGt(tslaSpent, 0);
        assertGt(okbFromTsla, 0);
        assertLe(rewardTsla, feeRouter.buybackCallerReward());
        assertEq(IERC20(USDC).balanceOf(address(feeRouter)), usdcBefore, "no stranded USDC");
        assertEq(feeRouter.pendingBuybackOKB(), okbBefore + okbFromTsla);
    }
}
