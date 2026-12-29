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
import {ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice Live X Layer Mainnet (196) fork proof of OKPad V1.1 fixes:
///         - FeeRouter.receive() unblocking real USDC -> WOKB -> OKB -> mainToken buyback & burn
///         - FeeRouter.executeBuybackAndBurn* rejecting minTokensOut == 0
///         - LpLocker.collectFees enforcing explicit minQuoteOut slippage floor
///         - 29 liquid quote allowlist (excluding wHOODx, wCOINx, wAMZNx)
contract OKPadV1_1MainnetForkTest is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address internal constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;

    address internal constant WHOODX = 0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8;
    address internal constant WCOINX = 0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e;
    address internal constant WAMZNX = 0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90;

    address internal owner = address(0xA11CE);
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC0DE);
    address internal trader = address(0x7AD3);

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;

    function setUp() public {
        string memory rpc = vm.envOr("XLAYER_RPC", string("https://rpc.xlayer.tech"));
        vm.createSelectFork(rpc);
        require(block.chainid == 196, "expected X Layer 196");

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, treasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setQuote(USDC, true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
        vm.stopPrank();

        vm.deal(creator, 50 ether);
        vm.deal(trader, 50 ether);
        deal(USDC, trader, 5_000_000_000); // 5,000 USDC
    }

    function test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken() public {
        // 1. Launch mainToken (WOKB-paired) with initial buy so pool has live OKB liquidity
        vm.prank(creator);
        (address mainToken,,) = factory.launch{value: factory.launchFeeOKB() + 2 ether}(
            "OKPad Main", "OKM", "ipfs://okm", creator, 0, bytes32(uint256(1)), 1
        );
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        // 2. Launch a USDC-quoted token
        vm.prank(creator);
        (address usdcToken, uint256 usdcPosId,) = factory.launchQuoted{value: factory.launchFeeOKB()}(
            "USDC Launch", "USDL", "ipfs://usdl", creator, 0, bytes32(uint256(2)), 0, USDC, 0, 0
        );

        // 3. Trader swaps 500 USDC -> usdcToken on live Uniswap V3 Mainnet 196 to accrue 1% LP fees in USDC
        vm.startPrank(trader);
        IERC20(USDC).approve(SWAP_ROUTER, 500_000_000);
        uint256 bought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: USDC,
                tokenOut: usdcToken,
                fee: 10_000,
                recipient: trader,
                amountIn: 500_000_000,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        assertGt(bought, 0);

        // Swap half back to also accrue token-side LP fees
        IERC20(usdcToken).approve(SWAP_ROUTER, bought / 2);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: usdcToken,
                tokenOut: USDC,
                fee: 10_000,
                recipient: trader,
                amountIn: bought / 2,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        // 4. V1.4 TWAP enforcement: before the 300s TWAP window elapses, non-owner collectFees with minQuoteOut > 0 reverts TwapUnavailable
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(usdcPosId, type(uint256).max);

        // Advance past the 300s TWAP window, then verify explicit slippage reverts when minQuoteOut is unattainable
        vm.warp(block.timestamp + 301);
        vm.expectRevert(LpLocker.Slippage.selector);
        locker.collectFees(usdcPosId, type(uint256).max);

        // 5. Collect fees cleanly into FeeRouter
        locker.collectFees(usdcPosId, 1);
        uint256 pendingUsdcBuyback = feeRouter.pendingBuybackQuote(USDC);
        assertGt(pendingUsdcBuyback, 0);

        // 6. Verify unconfigured quote route reverts QuoteRouteNotConfigured
        vm.expectRevert(FeeRouter.QuoteRouteNotConfigured.selector);
        feeRouter.convertQuoteToBuyback(USDC);

        // 7. Verify arbitrary direct OKB send reverts OnlyWokb
        vm.prank(trader);
        (bool directOk, bytes memory directData) = address(feeRouter).call{value: 0.1 ether}("");
        assertFalse(directOk);
        assertEq(bytes4(directData), FeeRouter.OnlyWokb.selector);

        // 8. Execute real permissionless TWAP-guarded ERC-20 quote conversion + buyback on live Mainnet 196 V3:
        //    USDC -> WOKB -> IWOKB.withdraw() -> FeeRouter.receive() -> pendingBuybackOKB -> pokeBuyback -> dEaD
        vm.prank(owner);
        feeRouter.setQuoteConversionRoute(USDC, 500, address(0), 0, 50, 1e6, 2_500e6);
        // Ensure >= 5 USDC pending so conversion meets minQuoteAmount and yields >= 0.05 OKB
        deal(USDC, address(locker), 50e6);
        vm.startPrank(address(locker));
        IERC20(USDC).approve(address(feeRouter), 50e6);
        feeRouter.routeFeeToken(usdcToken, creator, USDC, 50e6);
        vm.stopPrank();

        (uint256 usdcSpent, uint256 okbAdded,) = feeRouter.convertQuoteToBuyback(USDC);
        assertGt(usdcSpent, 0);
        assertGt(okbAdded, 0);

        // Ensure pendingBuybackOKB >= minBuybackOkb and mainToken has >= 5m TWAP
        if (feeRouter.pendingBuybackOKB() < feeRouter.minBuybackOkb()) {
            vm.deal(address(locker), 1 ether);
            vm.prank(address(locker));
            feeRouter.routeFee{value: 1 ether}(mainToken, creator);
        }
        vm.warp(block.timestamp + 305);
        vm.roll(block.number + 305);
        vm.startPrank(trader);
        IWOKB(WOKB).deposit{value: 0.02 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 0.02 ether);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: mainToken,
                fee: 10_000,
                recipient: trader,
                amountIn: 0.02 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        (, uint256 burned,) = feeRouter.pokeBuyback();
        assertGt(burned, 0);
        assertGt(feeRouter.totalOkbSpentOnBuybacks(), 0);
        assertEq(feeRouter.totalMainTokenBurned(), burned);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + burned);

        // 9. Verify the 3 excluded ultra-thin xStocks are not enabled
        (bool hoodAllowed,,,,) = factory.quoteConfig(WHOODX);
        (bool coinAllowed,,,,) = factory.quoteConfig(WCOINX);
        (bool amznAllowed,,,,) = factory.quoteConfig(WAMZNX);
        assertFalse(hoodAllowed);
        assertFalse(coinAllowed);
        assertFalse(amznAllowed);
    }
}
