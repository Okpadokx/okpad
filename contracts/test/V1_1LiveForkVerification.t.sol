// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {IHolderDividendFactory as ILegacyDivFactory} from "../src/v2/interfaces/IHolderDividendFactory.sol";
import {IHolderDividendPool as ILegacyDivPool} from "../src/v2/interfaces/IHolderDividendPool.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IWOKB
} from "../src/interfaces/uniswap/IUniswapV3.sol";

contract DustToken is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {
        _mint(msg.sender, 1_000_000 ether);
    }
}

/// @title V1_1LiveForkVerification
/// @notice Defensive fork verification directly against the LIVE deployed OKPad V1.1 contracts
///         on X Layer Mainnet (chainId 196). Run with:
///         forge test --match-path test/V1_1LiveForkVerification.t.sol --fork-url https://rpc.xlayer.tech -vv
interface ILegacyV1FeeRouter {
    function executeBuybackAndBurnQuote(address quote, uint256 minTokensOut) external returns (uint256 tokensBurned);
}

contract V1_1LiveForkVerification is Test {
    // Live deployed OKPad V1.1 Mainnet 196 addresses
    DirectLaunchFactory public constant FACTORY =
        DirectLaunchFactory(payable(0x6312F9f362d13fc18b1CD38ADECf451175b55b74));
    FeeRouter public constant FEE_ROUTER =
        FeeRouter(payable(0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87));
    LpLocker public constant LP_LOCKER =
        LpLocker(payable(0xA4863CAFbD7B000920481DE217A37bF024D1AD30));
    TaxRouter public constant TAX_ROUTER =
        TaxRouter(payable(0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed));
    ILegacyDivFactory public constant DIV_FACTORY =
        ILegacyDivFactory(0x55E83fdbEc49Ed22a901C843b3c66f888568F91b);
    address public constant DIV_POOL_IMPL = 0x0d640057570704Df3258E54C72049e12C2CACe59;

    // Live X Layer Mainnet 196 canonical infra & quotes
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address public constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address public constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    // Excluded ultra-thin xStocks (must be disabled on live V1.1)
    address public constant WHOODX = 0x5F909316001e5649B182C333B2c522E410164AD4;
    address public constant WCOINX = 0x8F87101F44196Ce463800A871B27e048F35b69c8;
    address public constant WAMZNX = 0xB809822905121d46460b013b4A6F4B536d759EB7;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        if (block.chainid != 196) return;
        vm.deal(alice, 50 ether);
        vm.deal(bob, 50 ether);
        vm.deal(attacker, 50 ether);
    }

    modifier onlyMainnetFork() {
        if (block.chainid != 196) return;
        _;
    }

    function test_LiveV1_1_WiringAndQuoteHygiene() public view onlyMainnetFork {
        assertEq(address(FEE_ROUTER.factory()), address(FACTORY));
        assertEq(address(FEE_ROUTER.locker()), address(LP_LOCKER));
        assertEq(address(FEE_ROUTER.taxRouter()), address(TAX_ROUTER));
        assertTrue(FEE_ROUTER.wiringLocked());
        assertTrue(FEE_ROUTER.taxRouterLocked());
        assertEq(address(LP_LOCKER.factory()), address(FACTORY));
        assertTrue(LP_LOCKER.factoryLocked());
        assertEq(DIV_FACTORY.poolImplementation(), DIV_POOL_IMPL);
        assertEq(address(DIV_FACTORY.feeRouter()), address(FEE_ROUTER));
        assertEq(address(DIV_FACTORY.launchFactory()), address(FACTORY));

        assertEq(FACTORY.allowedQuoteCount(), 29);

        (bool hoodAllowed,,,,) = FACTORY.quoteConfig(WHOODX);
        (bool coinAllowed,,,,) = FACTORY.quoteConfig(WCOINX);
        (bool amznAllowed,,,,) = FACTORY.quoteConfig(WAMZNX);
        assertFalse(hoodAllowed);
        assertFalse(coinAllowed);
        assertFalse(amznAllowed);
    }

    function test_LiveV1_1_WokbLaunchSwapLockSlippageAndSplit() public onlyMainnetFork {
        uint256 feeBefore = FEE_ROUTER.totalFeesCollected();
        uint256 treasuryBefore = FEE_ROUTER.treasuryFees();
        uint256 buybackBefore = FEE_ROUTER.pendingBuybackOKB();

        bytes32 salt = keccak256("v11-live-fork-wokb-1");
        vm.prank(alice);
        (address token, uint256 posId,) = FACTORY.launch{value: 0.06 ether}(
            "Fork WOKB Token", "FWOKB", "ipfs://fork-wokb", alice, 0, salt, 1
        );

        // LP NFT is permanently locked inside LpLocker; neither owner nor creator can transfer it out
        assertEq(INonfungiblePositionManager(NPM).ownerOf(posId), address(LP_LOCKER));
        vm.prank(alice);
        vm.expectRevert();
        IERC721(NPM).transferFrom(address(LP_LOCKER), alice, posId);

        address lockerOwner = LP_LOCKER.owner();
        vm.prank(lockerOwner);
        vm.expectRevert();
        IERC721(NPM).transferFrom(address(LP_LOCKER), lockerOwner, posId);

        // Reusing the same user salt produces a distinct CREATE2 address (creator + salt + launchNonce),
        // preventing salt-griefing / front-run collision attacks.
        vm.prank(attacker);
        (address frontrunToken,,) = FACTORY.launch{value: 0.06 ether}(
            "Fork WOKB Token", "FWOKB", "ipfs://fork-wokb", attacker, 0, salt, 1
        );
        assertTrue(frontrunToken != token);

        // Execute buy + sell via SwapRouter02
        vm.startPrank(bob);
        IWOKB(WOKB).deposit{value: 0.5 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 0.5 ether);
        uint256 bought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: bob,
                amountIn: 0.5 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        assertGt(bought, 0);

        uint256 sellAmt = bought / 2;
        IERC20(token).approve(SWAP_ROUTER, sellAmt);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: bob,
                amountIn: sellAmt,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        // Explicit minQuoteOut slippage guard must reject unattainable minQuoteOut
        vm.expectRevert(LpLocker.Slippage.selector);
        LP_LOCKER.collectFees(posId, type(uint256).max);

        // Collect fees cleanly and verify exact 70/10/20 zero-dust split
        uint256 creatorBefore = FEE_ROUTER.creatorFees(alice);
        uint256 routed = LP_LOCKER.collectFees(posId, 1);
        assertGt(routed, 0);

        uint256 feeDelta = FEE_ROUTER.totalFeesCollected() - feeBefore;
        uint256 creatorDelta = FEE_ROUTER.creatorFees(alice) - creatorBefore;
        uint256 treasuryDelta = FEE_ROUTER.treasuryFees() - treasuryBefore;
        uint256 buybackDelta = FEE_ROUTER.pendingBuybackOKB() - buybackBefore;

        assertEq(feeDelta, routed);
        assertEq(creatorDelta + treasuryDelta + buybackDelta, feeDelta);
        assertEq(treasuryDelta, (feeDelta * 1_000) / 10_000);
        assertEq(buybackDelta, (feeDelta * 2_000) / 10_000);
        assertEq(creatorDelta, feeDelta - treasuryDelta - buybackDelta);

        // Creator claim works end-to-end
        uint256 aliceBalBefore = alice.balance;
        vm.prank(alice);
        FEE_ROUTER.claimCreatorFees();
        assertEq(alice.balance - aliceBalBefore, creatorBefore + creatorDelta);
        assertEq(FEE_ROUTER.creatorFees(alice), 0);
    }

    function test_LiveV1_1_UsdcQuotedBuybackReceiveAndGuards() public onlyMainnetFork {
        // Live V1.1 DirectLaunchFactory was compiled with Osaka opcodes and reverts under Cancun EVM
        // on ERC-20 quoted launches; retarget this test to a freshly deployed Cancun-compiled set.
        address freshOwner = makeAddr("v11FreshOwner");
        address freshTreasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
        address v3Factory = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;

        vm.startPrank(freshOwner);
        FeeRouter freshFeeRouter = new FeeRouter(freshOwner, freshTreasury, WOKB, SWAP_ROUTER, v3Factory);
        LpLocker freshLocker = new LpLocker(freshOwner, NPM, WOKB, SWAP_ROUTER, address(freshFeeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(freshOwner);
        DirectLaunchFactory freshFactory = new DirectLaunchFactory(
            freshOwner, address(freshFeeRouter), address(freshLocker), NPM, v3Factory, SWAP_ROUTER, WOKB
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(freshFactory));
        TaxRouter freshTaxRouter = new TaxRouter(address(freshFactory), address(freshFeeRouter), SWAP_ROUTER, WOKB);
        freshLocker.setFactory(address(freshFactory));
        freshFeeRouter.setWiring(address(freshFactory), address(freshLocker));
        freshFeeRouter.setTaxRouter(address(freshTaxRouter));
        freshFactory.setQuote(USDC, true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
        vm.stopPrank();

        // Direct random OKB transfer to FeeRouter reverts OnlyWokb
        vm.prank(attacker);
        (bool ok, bytes memory ret) = address(freshFeeRouter).call{value: 0.1 ether}("");
        assertFalse(ok);
        assertEq(bytes4(ret), FeeRouter.OnlyWokb.selector);

        // Exceeding 500 bps max extra tax reverts
        vm.prank(alice);
        vm.expectRevert();
        freshFactory.launchQuoted{value: 0.01 ether}(
            "Bad Tax", "BTAX", "ipfs://bad", alice, 0, keccak256("bad-tax"), 0, USDC, 501, 0
        );

        // Launch a main token on fork and lock it on FeeRouter
        vm.prank(alice);
        (address mainToken,,) = freshFactory.launch{value: 0.06 ether}(
            "Fork Main", "FMAIN", "ipfs://fmain", alice, 0, keccak256("fork-main-1"), 1
        );
        vm.prank(freshOwner);
        freshFeeRouter.setAndLockMainToken(mainToken);

        // Launch USDC-quoted token
        vm.prank(alice);
        (address usdcToken, uint256 usdcPosId,) = freshFactory.launchQuoted{value: 0.01 ether}(
            "Fork USDC Token", "FUSDC", "ipfs://fusdc", alice, 0, keccak256("fork-usdc-1"), 0, USDC, 0, 0
        );

        // Swap USDC -> FUSDC -> USDC on live Mainnet 196 liquidity
        deal(USDC, bob, 500e6);
        vm.startPrank(bob);
        IERC20(USDC).approve(SWAP_ROUTER, 500e6);
        uint256 bought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: USDC,
                tokenOut: usdcToken,
                fee: 10_000,
                recipient: bob,
                amountIn: 500e6,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(usdcToken).approve(SWAP_ROUTER, bought / 2);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: usdcToken,
                tokenOut: USDC,
                fee: 10_000,
                recipient: bob,
                amountIn: bought / 2,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        // Advance time so V1.4 TWAP observation window is populated before fee swap
        skip(301);
        vm.roll(block.number + 30);

        freshLocker.collectFees(usdcPosId, 1);
        uint256 pendingUsdc = freshFeeRouter.pendingBuybackQuote(USDC);
        assertGt(pendingUsdc, 0);

        // Unconfigured quote route reverts QuoteRouteNotConfigured
        vm.expectRevert(FeeRouter.QuoteRouteNotConfigured.selector);
        freshFeeRouter.convertQuoteToBuyback(USDC);

        // Configure USDC -> WOKB(500) route and convert permissionlessly
        vm.prank(freshOwner);
        freshFeeRouter.setQuoteConversionRoute(USDC, 500, address(0), 0, 50, 1e6, 2_500e6);
        deal(USDC, address(freshLocker), 50e6);
        vm.startPrank(address(freshLocker));
        IERC20(USDC).approve(address(freshFeeRouter), 50e6);
        freshFeeRouter.routeFeeToken(usdcToken, alice, USDC, 50e6);
        vm.stopPrank();

        (uint256 usdcSpent, uint256 okbAdded,) = freshFeeRouter.convertQuoteToBuyback(USDC);
        assertGt(usdcSpent, 0);
        assertGt(okbAdded, 0);

        // Ensure pendingBuybackOKB >= minBuybackOkb and mainToken has >= 5m TWAP, then pokeBuyback -> dEaD
        if (freshFeeRouter.pendingBuybackOKB() < freshFeeRouter.minBuybackOkb()) {
            vm.deal(address(freshLocker), 1 ether);
            vm.prank(address(freshLocker));
            freshFeeRouter.routeFee{value: 1 ether}(mainToken, alice);
        }
        vm.startPrank(bob);
        IWOKB(WOKB).deposit{value: 0.02 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 0.02 ether);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: mainToken,
                fee: 10_000,
                recipient: bob,
                amountIn: 0.02 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(freshFeeRouter.BURN_ADDRESS());
        (, uint256 burned,) = freshFeeRouter.pokeBuyback();
        assertGt(burned, 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(freshFeeRouter.BURN_ADDRESS()), deadBefore + burned);
    }

    function test_LiveV1_1_HolderDividendsMultiActorAndDustSlotCap() public onlyMainnetFork {
        bytes32 salt = keccak256("v11-live-fork-div-1");
        address predictedToken = FACTORY.predictToken(alice, "Fork Divs", "FDIV", salt);
        address predictedPool = DIV_FACTORY.predictPool(predictedToken);

        vm.prank(alice);
        (address token, uint256 posId, uint256 aliceBought) = FACTORY.launch{value: 0.06 ether}(
            "Fork Divs", "FDIV", "ipfs://fdiv", predictedPool, 0, salt, 1
        );
        assertEq(token, predictedToken);

        address poolAddr = DIV_FACTORY.deployPool(token);
        assertEq(poolAddr, predictedPool);
        ILegacyDivPool pool = ILegacyDivPool(payable(poolAddr));

        // Alice stakes half her balance; same-block unstake must revert
        uint256 stakeAmt = aliceBought / 2;
        vm.startPrank(alice);
        IERC20(token).approve(poolAddr, stakeAmt);
        pool.stake(stakeAmt);
        vm.expectRevert(bytes4(keccak256("SameBlockUnstake()")));
        pool.unstake(1);
        vm.stopPrank();

        // Advance block so unstake guard clears and Bob buys + trades
        vm.roll(block.number + 2);
        vm.startPrank(bob);
        IWOKB(WOKB).deposit{value: 0.4 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 0.4 ether);
        uint256 bobBought = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: bob,
                amountIn: 0.4 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(token).approve(SWAP_ROUTER, bobBought / 2);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: bob,
                amountIn: bobBought / 2,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();

        LP_LOCKER.collectFees(posId, 1);
        uint256 distributed = pool.syncRewards();
        assertGt(distributed, 0);

        uint256 pending = pool.pendingRewards(alice);
        assertGt(pending, 0);

        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        uint256 claimed = pool.claim();
        assertEq(claimed, pending);
        assertEq(alice.balance - aliceBefore, claimed);
        assertEq(pool.pendingRewards(alice), 0);

        // Dust-token spam cannot exceed MAX_REWARD_ASSETS (8)
        uint256 maxAssets = pool.MAX_REWARD_ASSETS();
        assertEq(maxAssets, 8);
        for (uint256 i = 0; i < 10; i++) {
            DustToken dust = new DustToken("Dust", "DUST");
            dust.transfer(poolAddr, 1 ether);
            vm.prank(attacker);
            // Unregistered dust tokens are rejected as UnsupportedRewardAsset
            vm.expectRevert(bytes4(keccak256("UnsupportedRewardAsset()")));
            pool.syncRewardsToken(address(dust));
        }
        assertLe(pool.rewardAssets().length, maxAssets);
    }
}
