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
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {INonfungiblePositionManager} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Regression suite for OKPad V1.3 security fixes.
contract V1_3SecurityFixesTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;
    MockQuoteERC20 internal hopToken;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal executor = address(0xE1EC);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal otherCreator = address(0xB0B);
    address internal attacker = address(0xBAD);
    address internal alice = address(0xA1);

    function setUp() public {
        vm.warp(10_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        quote = new MockQuoteERC20("USD Coin", "USDC", 6);
        hopToken = new MockQuoteERC20("Hop USD", "HUSD", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(owner, address(feeRouter), address(factory), address(locker), address(swapRouter), address(npm), address(v3Factory), address(wokb));

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 10 ether);
        vm.deal(otherCreator, 10 ether);
        vm.deal(attacker, 10 ether);
        vm.deal(address(this), 100 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _launch(address who, address quoteAsset, address feeRec, bytes32 salt)
        internal
        returns (address token, uint256 posId)
    {
        vm.prank(who);
        (token, posId,) = factory.launchQuoted{value: 0.01 ether}(
            "V13 Token", "V13", "ipfs://v13", feeRec, 0, salt, 0, quoteAsset, 0, 0
        );
    }

    // -------------------------------------------------------------------------
    // Fix 1 & 2: Executor-only buybacks + explicit validated V3 path
    // -------------------------------------------------------------------------

    function test_V13_BuybackExecutorAccessAndRotation() public {
        assertEq(feeRouter.buybackExecutor(), owner);

        vm.prank(attacker);
        vm.expectRevert();
        feeRouter.setBuybackExecutor(attacker);

        vm.prank(owner);
        vm.expectRevert(FeeRouter.ZeroAddress.selector);
        feeRouter.setBuybackExecutor(address(0));

        vm.prank(owner);
        feeRouter.setBuybackExecutor(executor);
        assertEq(feeRouter.buybackExecutor(), executor);

        (address mainToken,) = _launch(creator, address(wokb), creator, bytes32("main1"));
        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        npm.seedRouter(mainToken, address(swapRouter), 100_000_000 ether);
        vm.deal(address(locker), 2 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 2 ether}(mainToken, creator);
        // pendingBuybackOKB == 0.4 ether

        // Stranger and old executor (owner) cannot execute
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.OnlyBuybackExecutor.selector);
        feeRouter.executeBuybackAndBurn(0.4 ether, 1);

        vm.prank(owner);
        vm.expectRevert(FeeRouter.OnlyBuybackExecutor.selector);
        feeRouter.executeBuybackAndBurn(0.4 ether, 1);

        // Invalid amounts revert
        vm.startPrank(executor);
        vm.expectRevert(FeeRouter.InvalidAmount.selector);
        feeRouter.executeBuybackAndBurn(0, 1);

        vm.expectRevert(FeeRouter.InvalidAmount.selector);
        feeRouter.executeBuybackAndBurn(0.4 ether + 1, 1);

        // Chunked execution: spend 0.15 ether first, leaving 0.25 ether
        uint256 burned1 = feeRouter.executeBuybackAndBurn(0.15 ether, 1_500 ether);
        assertEq(burned1, 1_500 ether);
        assertEq(feeRouter.pendingBuybackOKB(), 0.25 ether);

        // Spend remaining 0.25 ether
        uint256 burned2 = feeRouter.executeBuybackAndBurn(0.25 ether, 2_500 ether);
        assertEq(burned2, 2_500 ether);
        assertEq(feeRouter.pendingBuybackOKB(), 0);
        assertEq(feeRouter.totalOkbSpentOnBuybacks(), 0.4 ether);
        assertEq(feeRouter.totalMainTokenBurned(), 4_000 ether);
        vm.stopPrank();
    }

    function test_V13_QuoteBuybackPathValidationAndMultiHop() public {
        (address mainToken,) = _launch(creator, address(wokb), creator, bytes32("main2"));
        (address quoteToken,) = _launch(creator, address(quote), creator, bytes32("qt2"));

        vm.prank(owner);
        feeRouter.setAndLockMainToken(mainToken);

        // Register a 2-hop route: quote -(3000)-> hopToken -(500)-> wokb (and a 1-hop 3000 pool)
        (address a0, address a1) = address(quote) < address(hopToken)
            ? (address(quote), address(hopToken))
            : (address(hopToken), address(quote));
        v3Factory.registerPool(a0, a1, 3000, address(0x1111));
        (address b0, address b1) = address(hopToken) < address(wokb)
            ? (address(hopToken), address(wokb))
            : (address(wokb), address(hopToken));
        v3Factory.registerPool(b0, b1, 500, address(0x2222));

        // Seed swapRouter
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);
        npm.seedRouter(mainToken, address(swapRouter), 100_000_000 ether);

        // Route 100_000_000 quote -> 20_000_000 pendingBuybackQuote
        quote.mint(address(locker), 100_000_000);
        vm.startPrank(address(locker));
        quote.approve(address(feeRouter), 100_000_000);
        feeRouter.routeFeeToken(quoteToken, creator, address(quote), 100_000_000);
        vm.stopPrank();

        bytes memory validTwoHop = abi.encodePacked(address(quote), uint24(3000), address(hopToken), uint24(500), address(wokb));

        // Attacker blocked
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.OnlyBuybackExecutor.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, validTwoHop, 1, 1);

        vm.startPrank(owner);
        // Zero minWokbOut or zero minTokensOut reverts
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, validTwoHop, 0, 1);
        vm.expectRevert(FeeRouter.ZeroMinOut.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, validTwoHop, 1, 0);

        // Bad path length
        vm.expectRevert(FeeRouter.InvalidRoute.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, hex"1234", 1, 1);

        // Wrong start token
        bytes memory wrongStart = abi.encodePacked(address(hopToken), uint24(500), address(wokb));
        vm.expectRevert(FeeRouter.InvalidRoute.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, wrongStart, 1, 1);

        // Wrong end token
        bytes memory wrongEnd = abi.encodePacked(address(quote), uint24(3000), address(hopToken));
        vm.expectRevert(FeeRouter.InvalidRoute.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, wrongEnd, 1, 1);

        // Non-existent pool in path
        bytes memory missingPool = abi.encodePacked(address(quote), uint24(500), address(wokb));
        vm.expectRevert(FeeRouter.NoRoute.selector);
        feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, missingPool, 1, 1);

        // Valid 2-hop chunked buyback (10_000_000 of 20_000_000)
        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        uint256 burned = feeRouter.executeBuybackAndBurnQuote(address(quote), 10_000_000, validTwoHop, 1_000, 10_000_000);
        assertEq(burned, 10_000_000);
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), 10_000_000);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + burned);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // Fix 3: Per-creator nonce & atomic dividend pool attachment
    // -------------------------------------------------------------------------

    function test_V13_PerCreatorNonceImmuneToConcurrentLaunches() public {
        bytes32 salt = keccak256("vanity-salt");
        address predictedBefore = factory.predictToken(creator, "MyToken", "MYT", salt);
        assertEq(factory.creatorNonce(creator), 0);

        // Other creator launches 3 tokens concurrently
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(otherCreator);
            factory.launch{value: 0.01 ether}("Other", "OTH", "", otherCreator, 0, salt, 0);
        }
        assertEq(factory.creatorNonce(otherCreator), 3);
        assertEq(factory.creatorNonce(creator), 0);

        // Creator's prediction is completely unchanged!
        assertEq(factory.predictToken(creator, "MyToken", "MYT", salt), predictedBefore);

        vm.prank(creator);
        (address deployed,,) = factory.launch{value: 0.01 ether}("MyToken", "MYT", "", creator, 0, salt, 0);
        assertEq(deployed, predictedBefore);
        assertEq(factory.creatorNonce(creator), 1);

        // Reusing the same salt by the same creator deploys a new token at nonce 1 (no collision)
        address predictedNext = factory.predictToken(creator, "MyToken", "MYT", salt);
        assertTrue(predictedNext != deployed);
        vm.prank(creator);
        (address deployed2,,) = factory.launch{value: 0.01 ether}("MyToken", "MYT", "", creator, 0, salt, 0);
        assertEq(deployed2, predictedNext);
    }

    function test_V13_AtomicDividendPoolAttachmentPreventsMismatch() public {
        // One-shot setDividendFactory guard
        vm.prank(owner);
        vm.expectRevert(DirectLaunchFactory.DividendFactoryAlreadySet.selector);
        factory.setDividendFactory(address(divFactory));

        // Attacker launches first, trying to front-run creator
        _launch(attacker, address(wokb), attacker, bytes32("frontrun"));

        // Creator passes address(divFactory) as feeRecipient sentinel -> factory atomically deploys & attaches pool
        (address quoteToken,) = _launch(creator, address(quote), address(divFactory), bytes32("div-atomic"));
        address actualPool = factory.feeRecipientOf(quoteToken);
        assertEq(actualPool, divFactory.poolOf(quoteToken));
        assertEq(actualPool, divFactory.predictPool(quoteToken));

        HolderDividendPool pool = HolderDividendPool(payable(actualPool));
        assertEq(pool.launchToken(), quoteToken);
        assertEq(pool.rewardAsset(), address(quote), "atomic deploy must bind primary quote as rewardAsset");
    }

    // -------------------------------------------------------------------------
    // Fix 4: LpLocker safe TWAP window + no unprotected swaps
    // -------------------------------------------------------------------------

    function test_V13_LpLockerNoUnprotectedSwapWithoutTwap() public {
        (address token, uint256 posId) = _launch(creator, address(wokb), creator, bytes32("twap1"));
        uint256 tokenFees = 50_000 ether;
        uint256 wokbFees = 1 ether;

        vm.deal(address(this), 20 ether);
        wokb.deposit{value: 15 ether}();
        wokb.transfer(address(npm), wokbFees);
        wokb.transfer(address(swapRouter), 10 ether);

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), uint128(wokbFees));
        } else {
            npm.accrueFees(posId, uint128(wokbFees), uint128(tokenFees));
        }

        // Pool has no TWAP history yet (< MIN_TWAP_WINDOW)
        // 1) Stranger calling collectFees(posId, 1) MUST revert TwapUnavailable (blocks sandwich!)
        vm.prank(attacker);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);

        // 2) Stranger calling collectFees(posId) safely collects WOKB fees and parks tokenFees in pendingTokenFees
        vm.prank(attacker);
        uint256 routed = locker.collectFees(posId);
        assertEq(routed, wokbFees, "quote fees routed safely");
        assertEq(locker.pendingTokenFees(token), tokenFees, "token fees NOT swapped without TWAP");

        // 3) V1.4: Creator CANNOT bypass missing TWAP either; only owner may swap without a TWAP floor
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFeesForToken(token, tokenFees / 10_000);

        vm.prank(owner);
        uint256 routed2 = locker.collectFeesForToken(token, tokenFees / 10_000);
        assertEq(routed2, tokenFees / 10_000);
        assertEq(locker.pendingTokenFees(token), 0);
    }

    function test_V13_LpLockerAdaptiveTwapWindowBetween60And300s() public {
        (address token, uint256 posId) = _launch(creator, address(wokb), creator, bytes32("twap2"));
        uint256 tokenFees = 50_000 ether;

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        address poolAddr = v3Factory.getPool(token, address(wokb), 10_000);
        MockV3Pool mockPool = MockV3Pool(poolAddr);

        // 30s history (< MIN_TWAP_WINDOW=60s): still treated as unavailable
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        mockPool.setTwapWithAge(fairTick, 30);

        vm.prank(attacker);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.collectFees(posId, 1);

        // 90s history (>= 60s, < 300s): adaptive 90s TWAP is valid -> permissionless collect succeeds!
        mockPool.setTwapWithAge(fairTick, 90);
        vm.prank(attacker);
        uint256 routed = locker.collectFees(posId);
        assertEq(routed, tokenFees / 10_000);
        assertEq(locker.pendingTokenFees(token), 0);
    }

    // -------------------------------------------------------------------------
    // Review Fix: Authorized chunked swapPendingTokenFees for high-impact parked fees
    // -------------------------------------------------------------------------

    function test_V13_SwapPendingTokenFeesAuthorizedChunkedWokbAndQuote() public {
        (address token, uint256 posId) = _launch(creator, address(wokb), creator, bytes32("chunk-wokb"));
        uint256 tokenFees = 100_000 ether;

        (,, address token0,,,,,,,,,) = npm.positions(posId);
        if (token0 == token) {
            npm.accrueFees(posId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(posId, 0, uint128(tokenFees));
        }

        // Collect without TWAP -> parks all 100k tokenFees in pendingTokenFees
        vm.prank(attacker);
        locker.collectFees(posId);
        assertEq(locker.pendingTokenFees(token), tokenFees);

        wokb.deposit{value: 20 ether}();
        wokb.transfer(address(swapRouter), 20 ether);

        // Unauthorized caller reverts OnlyAuthorizedCollector
        vm.prank(attacker);
        vm.expectRevert(LpLocker.OnlyAuthorizedCollector.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 1);

        // Zero amount / > pending / zero minQuoteOut revert
        vm.startPrank(creator);
        vm.expectRevert(LpLocker.InvalidAmount.selector);
        locker.swapPendingTokenFees(token, 0, 1);
        vm.expectRevert(LpLocker.InvalidAmount.selector);
        locker.swapPendingTokenFees(token, tokenFees + 1, 1);
        vm.expectRevert(LpLocker.ZeroMinOut.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 0);

        // V1.4: Without TWAP, creator reverts TwapUnavailable; once TWAP is available, creator chunk succeeds with floor
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(token, 40_000 ether, 4 ether);

        // Set TWAP at fair rate (10_000 tokens = 1 WOKB) with 90s age
        address poolAddr = v3Factory.getPool(token, address(wokb), 10_000);
        int24 fairTick = token < address(wokb) ? int24(-92_103) : int24(92_103);
        MockV3Pool(poolAddr).setTwapWithAge(fairTick, 90);

        // Chunk 1 by creator: 40_000 ether -> 4 ether OKB routed 70/10/20
        uint256 out1 = locker.swapPendingTokenFees(token, 40_000 ether, 4 ether);
        assertEq(out1, 4 ether);
        assertEq(locker.pendingTokenFees(token), 60_000 ether);
        assertEq(locker.totalTokenFeesSwapped(), 40_000 ether);
        vm.stopPrank();

        // Chunk 2 by owner: remaining 60_000 ether -> 6 ether OKB routed 70/10/20
        vm.prank(owner);
        uint256 out2 = locker.swapPendingTokenFees(token, 60_000 ether, 6 ether);
        assertEq(out2, 6 ether);
        assertEq(locker.pendingTokenFees(token), 0);
        assertEq(locker.totalTokenFeesSwapped(), 100_000 ether);
        assertEq(feeRouter.creatorFees(creator), 7 ether);
        assertEq(feeRouter.treasuryFees(), 1 ether);
        assertEq(feeRouter.pendingBuybackOKB(), 2 ether);

        // Nothing left reverts NothingToCollect
        vm.prank(owner);
        vm.expectRevert(LpLocker.NothingToCollect.selector);
        locker.swapPendingTokenFees(token, 1, 1);

        // Also test ERC-20 quote path
        (address qToken, uint256 qPosId) = _launch(creator, address(quote), creator, bytes32("chunk-quote"));
        uint256 qTokenFees = 100_000_000;
        (,, address qToken0,,,,,,,,,) = npm.positions(qPosId);
        if (qToken0 == qToken) {
            npm.accrueFees(qPosId, uint128(qTokenFees), 0);
        } else {
            npm.accrueFees(qPosId, 0, uint128(qTokenFees));
        }
        locker.collectFees(qPosId);
        assertEq(locker.pendingTokenFees(qToken), qTokenFees);

        quote.mint(address(swapRouter), 100_000);
        // Without TWAP, creator reverts TwapUnavailable; owner can execute emergency no-TWAP recovery
        vm.prank(creator);
        vm.expectRevert(LpLocker.TwapUnavailable.selector);
        locker.swapPendingTokenFees(qToken, 50_000_000, 5_000);

        vm.prank(owner);
        uint256 qOut = locker.swapPendingTokenFees(qToken, 50_000_000, 5_000);
        assertEq(qOut, 5_000);
        assertEq(locker.pendingTokenFees(qToken), 50_000_000);
        assertEq(feeRouter.creatorFeesQuote(creator, address(quote)), 3_500);
        assertEq(feeRouter.treasuryFeesQuote(address(quote)), 500);
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), 1_000);
    }

    // -------------------------------------------------------------------------
    // Bonus Fix B: LpLocker rejects arbitrary NFTs
    // -------------------------------------------------------------------------

    function test_V13_LpLockerRejectsArbitraryNftTransfer() public {
        // Stranger mints an arbitrary LP NFT to themselves and tries to safeTransferFrom into LpLocker
        MockQuoteERC20 fakeA = new MockQuoteERC20("FakeA", "FA", 18);
        MockQuoteERC20 fakeB = new MockQuoteERC20("FakeB", "FB", 18);
        fakeA.mint(attacker, 100 ether);
        fakeB.mint(attacker, 100 ether);

        vm.startPrank(attacker);
        fakeA.approve(address(npm), 100 ether);
        fakeB.approve(address(npm), 100 ether);
        (uint256 arbitraryId,,,) = npm.mint(
            INonfungiblePositionManager.MintParams({
                token0: address(fakeA) < address(fakeB) ? address(fakeA) : address(fakeB),
                token1: address(fakeA) < address(fakeB) ? address(fakeB) : address(fakeA),
                fee: 10_000,
                tickLower: -200,
                tickUpper: 200,
                amount0Desired: 100 ether,
                amount1Desired: 100 ether,
                amount0Min: 0,
                amount1Min: 0,
                recipient: attacker,
                deadline: block.timestamp
            })
        );

        vm.expectRevert(LpLocker.UnexpectedNft.selector);
        npm.safeTransferFrom(attacker, address(locker), arbitraryId);
        vm.stopPrank();

        assertEq(npm.ownerOf(arbitraryId), attacker);
    }
}
