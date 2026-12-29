// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DeployMainnet} from "../script/DeployMainnet.s.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";

interface IPoolFeeCheck {
    function fee() external view returns (uint24);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface INPMFeeCheck {
    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function collect(CollectParams calldata p) external payable returns (uint256, uint256);
    function positions(uint256 tokenId)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128);
}

interface IV3FactoryFeeCheck {
    function getPool(address, address, uint24) external view returns (address);
}

/// @title V1_5AllQuotesOnePercentFeeForkTest
/// @notice Measures the exact 1% Uniswap V3 LP fee on both buy and sell and the exact 70/10/20
///         FeeRouter split across all 29 allowlisted quotes on a freshly deployed Cancun-compiled set.
contract V1_5AllQuotesOnePercentFeeForkTest is Test, DeployMainnet {
    address internal constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal owner = makeAddr("feeCheckOwner");
    address internal creator = makeAddr("feeCheckCreator");
    address internal trader = makeAddr("feeCheckTrader");

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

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

        vm.deal(creator, 100 ether);
        vm.deal(trader, 100 ether);
    }

    function _swap(address who, address tin, address tout, uint256 amt) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(tin).approve(SWAP_ROUTER, amt);
        out = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tin,
                tokenOut: tout,
                fee: 10_000,
                recipient: who,
                amountIn: amt,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    // Raw LP fees owed to the position, read by collecting as the locker (fork state only).
    function _owed(uint256 posId) internal returns (uint256 a0, uint256 a1) {
        uint256 snap = vm.snapshotState();
        INPMFeeCheck npm = INPMFeeCheck(address(factory.positionManager()));
        vm.prank(address(locker));
        (a0, a1) = npm.collect(
            INPMFeeCheck.CollectParams(posId, address(locker), type(uint128).max, type(uint128).max)
        );
        require(vm.revertToState(snap), "revert snapshot");
    }

    function test_Fork_All29Quotes_ExactOnePercentFeeAndSplit() public {
        if (block.chainid != MAINNET_CHAIN_ID) return;

        uint256 n = factory.allowedQuoteCount();
        assertEq(n, 29, "expected 29 allowlisted quotes");

        address[] memory seen = new address[](n);
        uint256 launches;
        uint256 buys;
        uint256 sells;
        uint256 collects;

        for (uint256 i = 0; i < n; i++) {
            address q = factory.allowedQuotes(i);
            for (uint256 j = 0; j < i; j++) assertTrue(seen[j] != q, "duplicate quote");
            seen[i] = q;
            (bool allowed,, uint256 preset0,,) = factory.quoteConfig(q);
            assertTrue(allowed, "quote not enabled");

            vm.prank(creator);
            (address tok, uint256 posId,) = factory.launchQuoted{value: 0.01 ether}(
                string.concat("FEE", vm.toString(i)),
                "FEE",
                "",
                creator,
                0,
                keccak256(abi.encode("v15-fee-check", i)),
                0,
                q,
                0,
                0
            );
            launches++;

            address pool = IV3FactoryFeeCheck(V3_FACTORY).getPool(tok, q, 10_000);
            assertTrue(pool != address(0), "pool missing at 1% tier");
            assertEq(IPoolFeeCheck(pool).fee(), 10_000, "pool fee tier != 1%");
            (,,,, uint24 posFee,,,,,,,) = INPMFeeCheck(address(factory.positionManager())).positions(posId);
            assertEq(posFee, 10_000, "position fee tier != 1%");

            uint256 buyAmt = preset0 / 100;
            if (q == WOKB) {
                vm.prank(trader);
                IWOKB(WOKB).deposit{value: buyAmt}();
            } else {
                deal(q, trader, buyAmt);
            }

            uint256 bought = _swap(trader, q, tok, buyAmt);
            buys++;
            (uint256 o0, uint256 o1) = _owed(posId);
            address t0 = IPoolFeeCheck(pool).token0();
            uint256 quoteFee = t0 == q ? o0 : o1;
            uint256 tokenFeeAfterBuy = t0 == q ? o1 : o0;
            // Exact-input buy: LP fee must be exactly 1% of input (floor), nothing on token side
            assertLe(quoteFee, buyAmt / 100, "buy fee > 1%");
            assertGe(quoteFee + 2, buyAmt / 100, "buy fee < 1%");
            assertEq(tokenFeeAfterBuy, 0, "unexpected token-side fee after buy");

            uint256 sellAmt = bought / 2;
            _swap(trader, tok, q, sellAmt);
            sells++;
            (o0, o1) = _owed(posId);
            uint256 tokenFee = t0 == q ? o1 : o0;
            uint256 quoteFee2 = t0 == q ? o0 : o1;
            // Sell-side LP fee must be 1% of tokens sold (within 1e-6 relative fee-growth rounding)
            assertApproxEqRel(tokenFee, sellAmt / 100, 1e12, "sell-side LP fee != 1% of tokens sold");
            assertEq(quoteFee2, quoteFee, "quote fee changed on sell");

            skip(301);
            vm.roll(block.number + 30);

            uint256 c0;
            uint256 t0s;
            uint256 b0;
            uint256 frBefore;
            if (q == WOKB) {
                c0 = feeRouter.creatorFees(creator);
                t0s = feeRouter.treasuryFees();
                b0 = feeRouter.pendingBuybackOKB();
                frBefore = address(feeRouter).balance;
            } else {
                c0 = feeRouter.creatorFeesQuote(creator, q);
                t0s = feeRouter.treasuryFeesQuote(q);
                b0 = feeRouter.pendingBuybackQuote(q);
                frBefore = IERC20(q).balanceOf(address(feeRouter));
            }

            locker.collectFees(posId);
            collects++;

            uint256 routed =
                (q == WOKB ? address(feeRouter).balance : IERC20(q).balanceOf(address(feeRouter))) - frBefore;
            uint256 cD = (q == WOKB ? feeRouter.creatorFees(creator) : feeRouter.creatorFeesQuote(creator, q)) - c0;
            uint256 tD = (q == WOKB ? feeRouter.treasuryFees() : feeRouter.treasuryFeesQuote(q)) - t0s;
            uint256 bD = (q == WOKB ? feeRouter.pendingBuybackOKB() : feeRouter.pendingBuybackQuote(q)) - b0;

            assertGt(routed, 0, "nothing routed");
            assertGe(routed, quoteFee, "routed < 1% buy fee");
            // Exact 70/10/20 split conservation
            assertEq(tD, routed / 10, "treasury != 10%");
            assertEq(bD, routed / 5, "buyback != 20%");
            assertEq(cD, routed - routed / 10 - routed / 5, "creator != remainder");
            assertEq(cD + tD + bD, routed, "split conservation");
            if (q != WOKB) {
                assertEq(IERC20(q).balanceOf(address(locker)), 0, "quote stuck on locker");
            }
        }

        assertEq(launches, 29);
        assertEq(buys, 29);
        assertEq(sells, 29);
        assertEq(collects, 29);
        console2.log("All 29 quotes exact 1% buy/sell fee + 70/10/20 split passed.");
    }
}
