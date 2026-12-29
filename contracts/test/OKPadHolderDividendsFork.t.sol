// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IDirectLaunchFactory} from "../src/interfaces/IDirectLaunchFactory.sol";
import {IFeeRouter} from "../src/interfaces/IFeeRouter.sol";
import {ILpLocker} from "../src/interfaces/ILpLocker.sol";
import {ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";

/// @notice End-to-end fork test against LIVE deployed OKPad V1 contracts on X Layer Mainnet (196).
contract OKPadHolderDividendsForkTest is Test {
    // Live deployed OKPad V1 Mainnet (196) contracts
    address internal constant LIVE_FACTORY = 0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B;
    address internal constant LIVE_FEE_ROUTER = 0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1;
    address internal constant LIVE_LP_LOCKER = 0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c;

    // Live X Layer Mainnet (196) canonical infrastructure
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    address internal creator = address(0xC2EA702);
    address internal holderA = address(0xA11CE);
    address internal holderB = address(0xB0B);
    address internal trader = address(0x72AD32);

    IDirectLaunchFactory internal factory = IDirectLaunchFactory(LIVE_FACTORY);
    IFeeRouter internal feeRouter = IFeeRouter(LIVE_FEE_ROUTER);
    ILpLocker internal locker = ILpLocker(LIVE_LP_LOCKER);
    HolderDividendFactory internal dividendFactory;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);

        vm.deal(creator, 10 ether);
        vm.deal(holderA, 100 ether);
        vm.deal(holderB, 100 ether);
        vm.deal(trader, 500 ether);

        uint256 g0 = gasleft();
        dividendFactory = new HolderDividendFactory(LIVE_FEE_ROUTER, LIVE_FACTORY);
        uint256 deployGas = g0 - gasleft();
        console2.log("HolderDividendFactory deploy gas:", deployGas);
        console2.log("Live basefee (wei):", block.basefee);
    }

    function test_Fork_LiveMainnet196_100PercentCreatorFeesToHolders() public {
        bytes32 salt = keccak256("okpad-holder-dividends-fork-v1");
        string memory name = "Dividend Live Test";
        string memory symbol = "DIVLIVE";

        // 1. Predict BOTH the launch token and its HolderDividendPool BEFORE launching!
        address predictedToken = factory.predictToken(creator, name, symbol, salt);
        address predictedPool = dividendFactory.predictPool(predictedToken);

        // 2. Launch on LIVE Mainnet DirectLaunchFactory with feeRecipient = predictedPool
        uint256 launchFee = factory.launchFeeOKB();
        vm.prank(creator);
        (address token, uint256 positionId,) = factory.launch{value: launchFee}(
            name, symbol, "ipfs://okpad-dividends-test", predictedPool, 0, salt, 0
        );
        assertEq(token, predictedToken);
        assertEq(factory.feeRecipientOf(token), predictedPool);

        // 3. Deploy the deterministic HolderDividendPool clone
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.deployPool(token)));
        assertEq(address(pool), predictedPool);

        // 4. Holder A and Holder B buy tokens on Uniswap V3 and stake 75% / 25%
        uint256 boughtA = _buyWithOkb(holderA, token, 0.5 ether);
        uint256 boughtB = _buyWithOkb(holderB, token, 0.5 ether);
        assertGt(boughtA, 0);
        assertGt(boughtB, 0);

        uint256 stakeUnit = boughtB < boughtA ? boughtB / 4 : boughtA / 4;
        uint256 stakeA = stakeUnit * 3; // 75%
        uint256 stakeB = stakeUnit; // 25%

        vm.startPrank(holderA);
        IERC20(token).approve(address(pool), stakeA);
        pool.stake(stakeA);
        vm.stopPrank();

        vm.startPrank(holderB);
        IERC20(token).approve(address(pool), stakeB);
        pool.stake(stakeB);
        vm.stopPrank();

        // 5. Trader generates real Uniswap V3 trading volume (buys + sells)
        for (uint256 i = 0; i < 3; i++) {
            uint256 out = _buyWithOkb(trader, token, 1 ether);
            _sellForOkb(trader, token, out / 2);
        }

        // 6. Collect LP fees via LIVE LpLocker -> routes 70/10/20 via LIVE FeeRouter
        uint256 feeRouterCreatorBefore = feeRouter.creatorFees(address(pool));
        locker.collectFees(positionId);
        uint256 creatorShareAccrued = feeRouter.creatorFees(address(pool)) - feeRouterCreatorBefore;
        assertGt(creatorShareAccrued, 0, "Expected live LP creator fees > 0");
        console2.log("Live 70% creator share routed to HolderDividendPool (wei):", creatorShareAccrued);

        // 7. Sync rewards into HolderDividendPool (pulls 100% of the 70% creator share)
        uint256 distributed = pool.syncRewards();
        assertEq(feeRouter.creatorFees(address(pool)), 0);
        assertApproxEqAbs(distributed, creatorShareAccrued, 1);

        // 8. Holders claim their exact 75% / 25% shares
        uint256 balABefore = holderA.balance;
        vm.prank(holderA);
        uint256 claimedA = pool.claim();
        assertEq(holderA.balance - balABefore, claimedA);

        uint256 balBBefore = holderB.balance;
        vm.prank(holderB);
        uint256 claimedB = pool.claim();
        assertEq(holderB.balance - balBBefore, claimedB);

        (, uint256 undistributed, uint256 totalReceived, uint256 totalClaimed,) = pool.assetState(address(0));
        assertEq(totalReceived, creatorShareAccrued);
        assertEq(totalClaimed, claimedA + claimedB);
        assertLe(claimedA + claimedB + undistributed, creatorShareAccrued);
        assertApproxEqAbs(claimedA + claimedB, creatorShareAccrued, 3);
        // 75% / 25% ratio verified within 3 wei rounding
        assertApproxEqAbs(claimedA, (creatorShareAccrued * 3) / 4, 3);
        assertApproxEqAbs(claimedB, creatorShareAccrued / 4, 3);

        // 9. Holders can safely unstake in the next block
        vm.roll(block.number + 1);
        vm.prank(holderA);
        pool.unstake(stakeA);
        vm.prank(holderB);
        pool.unstake(stakeB);
        assertEq(pool.totalStaked(), 0);
    }

    function _buyWithOkb(address buyer, address token, uint256 okbAmount) internal returns (uint256 amountOut) {
        vm.startPrank(buyer);
        IWOKB(WOKB).deposit{value: okbAmount}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbAmount);
        amountOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: buyer,
                amountIn: okbAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    function _sellForOkb(address seller, address token, uint256 tokenAmount) internal returns (uint256 amountOut) {
        vm.startPrank(seller);
        IERC20(token).approve(SWAP_ROUTER, tokenAmount);
        amountOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: seller,
                amountIn: tokenAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }
}
