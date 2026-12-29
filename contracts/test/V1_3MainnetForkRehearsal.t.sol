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
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @title V1_3MainnetForkRehearsalTest
/// @notice Full X Layer Mainnet (196) fork rehearsal of the OKPad V1.3 deploy:
///         - Deploys all 6 V1.3 contracts with exact DeployMainnet quote config (29 quotes) & treasury
///         - Tests all 29 quotes x both token orderings (58 live V3 launches)
///         - Tests atomic dividend launch + proves Bug 3 concurrent launch race fails
///         - Tests fee collection + adaptive TWAP + proves Bug 4 1-second swap ring-buffer attack fails
///         - Tests OKB buyback + proves Bug 2 permissionless sandwich attack fails
///         - Tests ERC-20 quote buyback (USDC & xBTC) + proves Bug 1 rigged 500-bps pool hijack fails
contract V1_3MainnetForkRehearsalTest is Test, DeployMainnet {
    address internal constant XBTC = 0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f;
    address internal constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
    address internal constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal owner = makeAddr("v13Owner");
    address internal creator = makeAddr("v13Creator");
    address internal trader = makeAddr("v13Trader");
    address internal attacker = makeAddr("v13Attacker");
    address internal staker = makeAddr("v13Staker");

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
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        divFactory = new HolderDividendFactory(owner, address(feeRouter), address(factory), address(locker), SWAP_ROUTER, NPM, V3_FACTORY, WOKB);
        divFactory.setTaxRouter(address(taxRouter));

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        _configureQuotes(factory);
        vm.stopPrank();

        vm.deal(owner, 50 ether);
        vm.deal(creator, 50 ether);
        vm.deal(trader, 50 ether);
        vm.deal(attacker, 50 ether);
        vm.deal(staker, 50 ether);
    }

    function test_Fork_V1_3_DeployInvariantsAndAll29QuotesBothOrderings() public onlyMainnetFork {
        // Verify preserved protocol constants & wiring
        assertEq(feeRouter.platformTreasury(), TREASURY);
        assertEq(feeRouter.CREATOR_BPS(), 7000);
        assertEq(feeRouter.TREASURY_BPS(), 1000);
        assertEq(feeRouter.BUYBACK_BPS(), 2000);
        assertEq(feeRouter.POOL_FEE(), 10_000);
        assertEq(feeRouter.buybackExecutor(), owner);
        assertEq(factory.launchFeeOKB(), 0.01 ether);
        assertEq(factory.allowedQuoteCount(), 29);
        assertTrue(factory.dividendFactoryLocked());
        assertEq(factory.dividendFactory(), address(divFactory));

        address launcher = makeAddr("v13MatrixLauncher");
        vm.deal(launcher, 5 ether);

        for (uint256 i = 0; i < 29; i++) {
            address q = factory.allowedQuotes(i);
            (bool allowed,,,,) = factory.quoteConfig(q);
            assertTrue(allowed, "quote not enabled");

            bytes32 saltBelow = _findSaltForOrdering(launcher, "V13Below", "V13B", q, true);
            _launchAndCheck(launcher, "V13Below", "V13B", q, 0, saltBelow, true);

            bytes32 saltAbove = _findSaltForOrdering(launcher, "V13Above", "V13A", q, false);
            _launchAndCheck(launcher, "V13Above", "V13A", q, 0, saltAbove, false);
        }
        console2.log("V1.3 fork rehearsal: all 29 quotes x 2 orderings (58 launches) passed.");
    }

    /// @notice Bug 3 regression on live fork: concurrent launch cannot break dividend launch.
    function test_Fork_V1_3_DividendLaunchAndBug3AttackFails() public onlyMainnetFork {
        bytes32 victimSalt = keccak256("v13-victim-div");
        address predictedToken = factory.predictToken(creator, "DivCoin", "DIVC", victimSalt);
        address predictedPool = divFactory.predictPool(predictedToken);

        // Attacker front-runs with a concurrent launch
        vm.prank(attacker);
        factory.launch{value: 0.01 ether}("FrontRun", "FR", "", attacker, 0, keccak256("fr"), 0);

        // Victim's prediction STILL matches AND atomic sentinel attaches the exact pool
        assertEq(factory.predictToken(creator, "DivCoin", "DIVC", victimSalt), predictedToken);
        vm.prank(creator);
        (address token, uint256 posId, uint256 creatorBought) = factory.launch{value: 0.11 ether}(
            "DivCoin", "DIVC", "ipfs://div", address(divFactory), 0, victimSalt, 1
        );
        assertEq(token, predictedToken, "token address unaffected by concurrent launch");
        assertEq(factory.feeRecipientOf(token), predictedPool, "dividend pool attached atomically");
        assertEq(divFactory.poolOf(token), predictedPool, "dividend pool deployed atomically");
        assertGt(creatorBought, 0);

        // Staker buys & stakes
        vm.startPrank(staker);
        IWOKB(WOKB).deposit{value: 2 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, type(uint256).max);
        uint256 stakerTok = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: staker,
                amountIn: 2 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        HolderDividendPool pool = HolderDividendPool(payable(predictedPool));
        assertGt(stakerTok, 0);
        assertEq(pool.eligibleBalance(staker), stakerTok, "automatic balance tracking without staking");
        vm.stopPrank();

        // Advance time & block so TWAP is valid and MIN_ROUND_DURATION has elapsed
        vm.warp(vm.getBlockTimestamp() + pool.MIN_ROUND_DURATION());
        vm.roll(vm.getBlockNumber() + 120);

        // Outsider cannot collect LP fees early on a dividend-enabled token
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.collectFees(posId);

        // Permissionless syncRewards atomically collects LP fees via LpLocker and closes the round
        uint256 synced = pool.syncRewards();
        assertGt(synced, 0);

        uint256 stakerBalBefore = staker.balance;
        vm.prank(staker);
        uint256 claimed = pool.claim();
        assertGt(claimed, 0);
        assertEq(staker.balance, stakerBalBefore + claimed);
    }

    /// @notice Bug 4 regression on live fork: 1-second swap ring-buffer overwrite cannot disable protection.
    function test_Fork_V1_3_FeeCollectionAndBug4AttackFails() public onlyMainnetFork {
        vm.prank(creator);
        (address tok, uint256 posId,) = factory.launch{value: 0.21 ether}(
            "TwapCoin", "TWAP", "", creator, 0, keccak256("v13-twap"), 1
        );

        // Verify cardinality was grown to 32
        address v3Pool = factory.getTokenInfo(tok).pool;
        (,,,, uint16 cardNext,,) = IUniswapV3Pool(v3Pool).slot0();
        assertGe(cardNext, 32, "cardinalityNext should be >= 32");

        // Trader buys & sells to generate BOTH quote-side and token-side LP fees
        vm.startPrank(trader);
        IWOKB(WOKB).deposit{value: 2 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, type(uint256).max);
        uint256 bought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: tok,
                fee: 10_000,
                recipient: trader,
                amountIn: 0.5 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(tok).approve(SWAP_ROUTER, type(uint256).max);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tok,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: trader,
                amountIn: bought / 2,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        // Warp 600s, then execute 35 consecutive 1-second swaps to overwrite all 32 ring-buffer slots!
        vm.warp(vm.getBlockTimestamp() + 600);
        vm.roll(vm.getBlockNumber() + 600);

        vm.startPrank(attacker);
        IWOKB(WOKB).deposit{value: 1 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, type(uint256).max);
        uint256 t = vm.getBlockTimestamp();
        uint256 b = vm.getBlockNumber();
        for (uint256 i = 0; i < 40; i++) {
            t += 1;
            b += 1;
            vm.warp(t);
            vm.roll(b);
            ISwapRouter02(SWAP_ROUTER).exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: WOKB,
                    tokenOut: tok,
                    fee: 10_000,
                    recipient: attacker,
                    amountIn: 0.005 ether,
                    amountOutMinimum: 1,
                    sqrtPriceLimitX96: 0
                })
            );
        }

        // Now oldest observation is ~31s old (< MIN_TWAP_WINDOW = 60s):
        // 1) Attacker calling collectFees(posId, 1) MUST revert TwapUnavailable (cannot sandwich!)
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);

        // 2) Attacker calling collectFees(posId) safely routes WOKB fees and parks tokenFees (NO zero-min swap!)
        uint256 routedQuoteOnly = locker.collectFees(posId);
        assertGt(routedQuoteOnly, 0);
        assertGt(locker.pendingTokenFees(tok), 0, "tokenFees safely parked without TWAP");
        vm.stopPrank();

        // 3) V1.4: Creator CANNOT bypass missing TWAP either; only owner may collect without TWAP
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);

        vm.prank(owner);
        uint256 routedOwner = locker.collectFees(posId, 1);
        assertGt(routedOwner, 0);
        assertEq(locker.pendingTokenFees(tok), 0);
    }

    /// @notice Bug 1 & Bug 2 regression on live fork:
    ///         - Bug 2: Attacker cannot sandwich OKB buyback; executor succeeds & burns mainToken.
    ///         - Bug 1: Attacker creates rigged 500-bps xBTC/WOKB pool; attacker cannot trigger buyback,
    ///                  and executor swaps xBTC & USDC over canonical deep V3 routes with nonzero minimums.
    function test_Fork_V1_3_BuybacksOkbAndErc20QuotesAndBug1Bug2AttacksFail() public onlyMainnetFork {
        // 1. Launch & lock mainToken on WOKB
        vm.prank(creator);
        (address mainToken, uint256 mainPosId,) = factory.launch{value: 0.51 ether}(
            "OKPad Main", "OKPAD", "", creator, 0, keccak256("v13-main"), 1
        );
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        // Collect fees on mainToken -> populates pendingBuybackOKB
        vm.warp(vm.getBlockTimestamp() + 120);
        vm.roll(vm.getBlockNumber() + 120);
        locker.collectFees(mainPosId);
        uint256 pendingOkb = feeRouter.pendingBuybackOKB();
        assertGt(pendingOkb, 0);

        // Bug 2 attack fails: attacker cannot call executeBuybackAndBurn
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.OnlyBuybackExecutor.selector);
        feeRouter.executeBuybackAndBurn(pendingOkb, 1);

        // Executor executes OKB buyback cleanly
        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        vm.prank(owner);
        uint256 burnedOkb = feeRouter.executeBuybackAndBurn(pendingOkb, 1);
        assertGt(burnedOkb, 0);
        assertEq(feeRouter.pendingBuybackOKB(), 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + burnedOkb);

        // 2. Bug 1 attack: Attacker creates a rigged 500-bps xBTC/WOKB pool on live X Layer V3!
        assertEq(IUniswapV3Factory(V3_FACTORY).getPool(XBTC, WOKB, 500), address(0), "500bps xBTC/WOKB should not exist yet");
        (address t0, address t1) = XBTC < WOKB ? (XBTC, WOKB) : (WOKB, XBTC);
        // Distorted price (~1000x off)
        uint160 riggedSqrtPrice = uint160(1) << 96;
        vm.prank(attacker);
        address riggedPool = INonfungiblePositionManager(NPM).createAndInitializePoolIfNecessary(t0, t1, 500, riggedSqrtPrice);
        assertTrue(riggedPool != address(0), "rigged 500bps pool created");

        // Launch an xBTC-quoted token and accrue xBTC fees into FeeRouter
        vm.prank(creator);
        (address xbtcTok, uint256 xbtcPosId,) = factory.launchQuoted{value: 0.01 ether}(
            "BTC Meme", "BTCM", "", creator, 0, keccak256("v13-xbtc"), 0, XBTC, 0, 0
        );

        // Buy xBTC on live X Layer (WOKB -(500)-> USDC -(3000)-> xBTC or WOKB -(3000)-> xBTC)
        // Check which pool exists for xBTC <-> WOKB or xBTC <-> USDC
        address xbtcWokb3000 = IUniswapV3Factory(V3_FACTORY).getPool(XBTC, WOKB, 3000);
        address xbtcUsdc3000 = IUniswapV3Factory(V3_FACTORY).getPool(XBTC, USDC, 3000);
        address xbtcUsdc500 = IUniswapV3Factory(V3_FACTORY).getPool(XBTC, USDC, 500);
        console2.log("xBTC/WOKB 3000:", xbtcWokb3000);
        console2.log("xBTC/USDC 3000:", xbtcUsdc3000);
        console2.log("xBTC/USDC 500:", xbtcUsdc500);

        // Give trader some xBTC via deal() and trade on xbtcTok pool to generate xBTC LP fees
        uint256 tradeXbtc = 10_000_000; // 0.1 xBTC (8 decimals)
        deal(XBTC, trader, tradeXbtc);
        vm.startPrank(trader);
        IERC20(XBTC).approve(SWAP_ROUTER, tradeXbtc);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: XBTC,
                tokenOut: xbtcTok,
                fee: 10_000,
                recipient: trader,
                amountIn: tradeXbtc,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        locker.collectFees(xbtcPosId);
        uint256 pendingXbtc = feeRouter.pendingBuybackQuote(XBTC);
        assertGt(pendingXbtc, 0, "pendingBuybackQuote(XBTC) > 0");

        // Bug 1 attack fails: attacker cannot call executeBuybackAndBurnQuote (even with rigged 500-bps path)
        bytes memory riggedPath = abi.encodePacked(XBTC, uint24(500), WOKB);
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.OnlyBuybackExecutor.selector);
        feeRouter.executeBuybackAndBurnQuote(XBTC, pendingXbtc, riggedPath, 1, 1);

        // Executor uses real canonical deep route (xBTC -(3000)-> WOKB or xBTC -(500)-> USDC -(500)-> WOKB)
        // with a real nonzero minWokbOut (> 0.01 OKB for 0.0002 xBTC!)
        bytes memory realXbtcPath = abi.encodePacked(XBTC, uint24(500), USDT0, uint24(500), WOKB);

        uint256 supplyBeforeXbtc = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBeforeXbtc = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        vm.prank(owner);
        uint256 burnedXbtc = feeRouter.executeBuybackAndBurnQuote(XBTC, pendingXbtc, realXbtcPath, 1e14, 1);
        assertGt(burnedXbtc, 0);
        assertEq(feeRouter.pendingBuybackQuote(XBTC), 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBeforeXbtc);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBeforeXbtc + burnedXbtc);

        // Also test USDC quote buyback over USDC -(500)-> WOKB
        vm.prank(creator);
        (address usdcTok, uint256 usdcPosId,) = factory.launchQuoted{value: 0.01 ether}(
            "USD Meme", "USDM", "", creator, 0, keccak256("v13-usdc"), 0, USDC, 0, 0
        );
        deal(USDC, trader, 500e6);
        vm.startPrank(trader);
        IERC20(USDC).approve(SWAP_ROUTER, 500e6);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: USDC,
                tokenOut: usdcTok,
                fee: 10_000,
                recipient: trader,
                amountIn: 500e6,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        locker.collectFees(usdcPosId);
        uint256 pendingUsdc = feeRouter.pendingBuybackQuote(USDC);
        assertGt(pendingUsdc, 0);

        bytes memory usdcPath = abi.encodePacked(USDC, uint24(500), WOKB);
        vm.prank(owner);
        uint256 burnedUsdc = feeRouter.executeBuybackAndBurnQuote(USDC, pendingUsdc, usdcPath, 1e14, 1);
        assertGt(burnedUsdc, 0);
        assertEq(feeRouter.pendingBuybackQuote(USDC), 0);
    }

    /// @notice Regression for review PoC: high-impact pendingTokenFees unstuck via authorized swapPendingTokenFees.
    function test_Fork_V1_3_SwapPendingTokenFeesUnsticksHighImpactBalance() public onlyMainnetFork {
        vm.prank(creator);
        (address token, uint256 posId,) = factory.launch{value: 0.01 ether}(
            "StuckFee", "STUCK", "ipfs://s", creator, 0, keccak256("v13-stuck"), 0
        );

        vm.startPrank(trader);
        IWOKB(WOKB).deposit{value: 20 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, type(uint256).max);
        IERC20(token).approve(SWAP_ROUTER, type(uint256).max);
        uint256 bought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB, tokenOut: token, fee: 10_000, recipient: trader,
                amountIn: 10 ether, amountOutMinimum: 1, sqrtPriceLimitX96: 0
            })
        );
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token, tokenOut: WOKB, fee: 10_000, recipient: trader,
                amountIn: bought / 2, amountOutMinimum: 1, sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        vm.warp(vm.getBlockTimestamp() + 300);
        vm.roll(vm.getBlockNumber() + 300);

        // Simulate 50M parked pendingTokenFees (>5% price impact vs TWAP)
        bytes32 pSlot = keccak256(abi.encode(token, uint256(4)));
        vm.store(address(locker), pSlot, bytes32(uint256(50_000_000 ether)));
        deal(token, address(locker), 50_000_000 ether);
        assertEq(locker.pendingTokenFees(token), 50_000_000 ether);

        // Permissionless collect routes WOKB fees and keeps 50M+ tokenFees parked
        locker.collectFees(posId);
        uint256 stuck = locker.pendingTokenFees(token);
        assertGe(stuck, 50_000_000 ether);

        // Unauthorized cannot call swapPendingTokenFees
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 5_000_000 ether, 1);

        // V1.4: Full 50M swap in one shot exceeds 5% TWAP floor and reverts Slippage even for creator!
        vm.prank(creator);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.swapPendingTokenFees(token, stuck, 1);

        // Creator chunks 50M+ in TWAP-safe tranches with time spacing so each tranche respects the 5% TWAP floor!
        uint256 creatorFeesBefore = feeRouter.creatorFees(creator);
        uint256 chunk = 5_000_000 ether;
        while (locker.pendingTokenFees(token) > 0) {
            uint256 rem = locker.pendingTokenFees(token);
            uint256 amt = rem < chunk ? rem : chunk;
            vm.prank(creator);
            uint256 out = locker.swapPendingTokenFees(token, amt, 1);
            assertGt(out, 0);
            vm.warp(vm.getBlockTimestamp() + 301);
            vm.roll(vm.getBlockNumber() + 301);
        }
        assertEq(locker.pendingTokenFees(token), 0, "all parked fees unstuck");
        assertGt(feeRouter.creatorFees(creator), creatorFeesBefore, "routed through FeeRouter");
    }

    function _findSaltForOrdering(
        address launcher,
        string memory name,
        string memory sym,
        address quote,
        bool wantBelow
    ) internal view returns (bytes32) {
        for (uint256 i = 1; i < 400; i++) {
            bytes32 s = keccak256(abi.encode(quote, wantBelow, i));
            address pred = factory.predictToken(launcher, name, sym, s);
            if (wantBelow ? pred < quote : pred > quote) return s;
        }
        revert("salt not found");
    }

    function _launchAndCheck(
        address launcher,
        string memory name,
        string memory sym,
        address quote,
        uint8 preset,
        bytes32 salt,
        bool expectBelow
    ) internal {
        vm.prank(launcher);
        (address token, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
            name, sym, "", launcher, preset, salt, 0, quote, 0, 0
        );
        assertTrue(expectBelow ? token < quote : token > quote, "ordering");
        assertTrue(factory.isLaunchToken(token), "registered");
        assertEq(factory.quoteOf(token), quote, "quote");
        assertEq(locker.positionOf(token), posId, "position");
        assertEq(IERC721(NPM).ownerOf(posId), address(locker), "locked");
        assertEq(IERC20(token).balanceOf(address(factory)), 0, "no leftover");
    }
}
