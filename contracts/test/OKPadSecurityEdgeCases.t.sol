// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {
    MockWOKB,
    MockQuoteERC20,
    MockV3Factory,
    MockPositionManager,
    MockSwapRouter
} from "./helpers/OKPadMocks.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    SwapParams,
    ModifyLiquidityParams,
    BalanceDelta,
    V4HookFlags,
    V4DeltaLibrary
} from "../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../src/v2/OKPadV2Factory.sol";
import {MockERC20V2, MockV4PoolManager, MockHolderDividendFactoryV2} from "./v2/OKPadV2Hook.t.sol";

/// @notice ERC-20 that burns 5% on every transfer to test fee-on-transfer accounting solvency.
contract FeeOnTransferERC20 is ERC20 {
    uint256 public constant FEE_BPS = 500; // 5%

    constructor() ERC20("FeeOnTransfer", "FOT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = (value * FEE_BPS) / 10_000;
            uint256 net = value - fee;
            if (fee > 0) {
                super._update(from, address(0), fee);
            }
            super._update(from, to, net);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @title OKPadSecurityEdgeCasesTest
/// @notice Adversarial security & boundary edge-case suite spanning OKPad V1,
///         HolderDividendFactory/HolderDividendPool, and OKPad V2 Uniswap V4 Hooks.
contract OKPadSecurityEdgeCasesTest is Test {
    // V1 stack
    MockWOKB internal wokb;
    MockQuoteERC20 internal usdc;
    MockQuoteERC20 internal junkToken;
    MockV3Factory internal v3Factory;
    MockPositionManager internal posManager;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal lpLocker;
    DirectLaunchFactory internal v1Factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal dividendFactory;

    // V2 stack
    MockV4PoolManager internal v4Pm;
    MockHolderDividendFactoryV2 internal v2DivFactory;
    OKPadV2Hook internal v2Hook;
    OKPadV2Factory internal v2Factory;
    MockERC20V2 internal v2LaunchToken;
    MockERC20V2 internal v2QuoteToken;

    address internal treasury = address(0x7EA501);
    address internal buybackVault = address(0xB07B01);
    address internal creator = address(0xC2EA01);
    address internal partner = address(0x9A2701);
    address internal alice = address(0xA11CE1);
    address internal bob = address(0xB0B001);
    address internal attacker = address(0xBAD001);
    address internal exemptWallet = address(0xE1E0971);

    function setUp() public {
        vm.warp(1_750_000_000);
        vm.roll(1_000);

        // --- Deploy V1 stack ---
        wokb = new MockWOKB();
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        junkToken = new MockQuoteERC20("Junk", "JUNK", 18);
        v3Factory = new MockV3Factory();
        posManager = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        feeRouter = new FeeRouter(address(this), treasury, address(wokb), address(swapRouter), address(v3Factory));
        lpLocker = new LpLocker(address(this), address(posManager), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(address(this));
        v1Factory = new DirectLaunchFactory(
            address(this),
            address(feeRouter),
            address(lpLocker),
            address(posManager),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(v1Factory));
        taxRouter = new TaxRouter(address(v1Factory), address(feeRouter), address(swapRouter), address(wokb));

        feeRouter.setWiring(address(v1Factory), address(lpLocker));
        feeRouter.setTaxRouter(address(taxRouter));
        lpLocker.setFactory(address(v1Factory));
        v1Factory.setQuote(address(usdc), true, 6, 3_200e6, 10_000e6, 20_000e6);

        dividendFactory = new HolderDividendFactory(address(this), address(feeRouter), address(v1Factory), address(lpLocker), address(swapRouter), address(posManager), address(v3Factory), address(wokb));
        dividendFactory.setTaxRouter(address(taxRouter));
        v1Factory.setDividendFactory(address(dividendFactory));

        // --- Deploy V2 stack ---
        v4Pm = new MockV4PoolManager();
        v2DivFactory = new MockHolderDividendFactoryV2();
        v2Hook = new OKPadV2Hook(address(v4Pm), treasury, buybackVault, address(0));
        v2Factory = new OKPadV2Factory(address(v4Pm), address(v2Hook), address(feeRouter), address(v2DivFactory));
        v2Hook.setFactory(address(v2Factory));

        v2LaunchToken = new MockERC20V2("V2 Sec Token", "V2SEC", 1_000_000 ether);
        v2QuoteToken = new MockERC20V2("V2 Quote", "V2Q", 1_000_000 ether);

        vm.deal(creator, 100 ether);
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(attacker, 100 ether);
        vm.deal(address(lpLocker), 100 ether);
    }

    // =========================================================================
    // V1 CORE SECURITY EDGE CASES
    // =========================================================================

    function test_V1_AccessControl_UnauthorizedCallsRevert() public {
        vm.startPrank(attacker);

        vm.expectRevert();
        v1Factory.setLaunchFeeOKB(0);

        vm.expectRevert();
        v1Factory.setQuote(address(junkToken), true, 18, 1 ether, 2 ether, 3 ether);

        vm.expectRevert();
        feeRouter.setWiring(attacker, attacker);

        vm.expectRevert();
        feeRouter.setTaxRouter(attacker);

        vm.expectRevert();
        feeRouter.setAndLockMainToken(address(junkToken));

        vm.expectRevert();
        lpLocker.setFactory(attacker);

        vm.expectRevert(LpLocker.OnlyFactory.selector);
        lpLocker.lockPosition(address(junkToken), 999);

        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFee{value: 1 ether}(address(junkToken), creator);

        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFeeToken(address(junkToken), creator, address(usdc), 100e6);

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();

        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFeesQuote(address(usdc));

        vm.stopPrank();
    }

    function test_V1_TaxCapBoundary_500BpsAllowed_501BpsReverts() public {
        uint256 fee = v1Factory.launchFeeOKB();

        vm.prank(creator);
        (address token500,,) = v1Factory.launchQuoted{value: fee}(
            "Cap500", "C500", "ipfs://c500", creator, 0, bytes32("s500"), 0, address(usdc), 500, 0
        );
        assertEq(v1Factory.extraTaxBpsOf(token500), 500);

        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.TaxTooHigh.selector);
        v1Factory.launchQuoted{value: fee}(
            "Cap501", "C501", "ipfs://c501", creator, 0, bytes32("s501"), 0, address(usdc), 501, 0
        );
    }

    function test_V1_ZeroAmountAndEmptyClaimGuardsRevert() public {
        uint256 fee = v1Factory.launchFeeOKB();
        vm.prank(creator);
        (address token,,) = v1Factory.launch{value: fee}("ZeroTest", "ZT", "ipfs://zt", creator, 0, bytes32("zt"), 0);

        vm.prank(address(lpLocker));
        vm.expectRevert(FeeRouter.ZeroFee.selector);
        feeRouter.routeFee{value: 0}(token, creator);

        vm.prank(address(lpLocker));
        vm.expectRevert(FeeRouter.ZeroFee.selector);
        feeRouter.routeFeeToken(token, creator, address(usdc), 0);

        vm.prank(alice);
        vm.expectRevert(TaxRouter.ZeroAmount.selector);
        taxRouter.buyWithQuote(token, 0, 0);

        vm.prank(alice);
        vm.expectRevert(TaxRouter.ZeroAmount.selector);
        taxRouter.sellForQuote(token, 0, 0);

        vm.prank(creator);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        vm.prank(treasury);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();
    }

    function test_V1_WiringAndMainTokenArePermanentlyImmutable() public {
        vm.expectRevert(FeeRouter.WiringAlreadyLocked.selector);
        feeRouter.setWiring(address(v1Factory), address(lpLocker));

        vm.expectRevert(FeeRouter.TaxRouterAlreadyLocked.selector);
        feeRouter.setTaxRouter(address(taxRouter));

        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        lpLocker.setFactory(address(v1Factory));

        uint256 fee = v1Factory.launchFeeOKB();
        vm.prank(creator);
        (address mainTok,,) = v1Factory.launch{value: fee}("Main", "MAIN", "ipfs://main", creator, 0, bytes32("m1"), 0);

        feeRouter.setAndLockMainToken(mainTok);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(mainTok);
    }

    function test_V1_LpLocker_RejectsUnexpectedNftSender() public {
        vm.prank(attacker);
        vm.expectRevert(LpLocker.UnexpectedNft.selector);
        lpLocker.onERC721Received(attacker, attacker, 1, "");
    }

    function testFuzz_V1_DustWeiFeeConservation(uint96 rawAmount) public {
        uint256 amount = bound(uint256(rawAmount), 1, 100_000 ether);
        (uint256 c, uint256 t, uint256 b) = feeRouter.previewSplit(amount);
        assertEq(c + t + b, amount, "V1 70/10/20 split lost wei");
        assertEq(t, (amount * 1_000) / 10_000);
        assertEq(b, (amount * 2_000) / 10_000);
        assertGe(c, (amount * 7_000) / 10_000);
    }

    // =========================================================================
    // HOLDER DIVIDEND FACTORY & POOL SECURITY EDGE CASES
    // =========================================================================

    function test_Dividends_ImplementationLockedAgainstInitialization() public {
        HolderDividendPool impl = HolderDividendPool(payable(dividendFactory.poolImplementation()));
        address[] memory empty = new address[](0);
        vm.expectRevert(IHolderDividendPool.AlreadyInitialized.selector);
        impl.initialize(address(junkToken), address(0), address(2), address(feeRouter), address(v1Factory), empty);
    }

    function test_Dividends_ZeroAmountSameBlockUnstakeAndUnsupportedAssetGuards() public {
        uint256 fee = v1Factory.launchFeeOKB();
        address predicted = dividendFactory.predictPool(
            v1Factory.predictToken(creator, "DivSec", "DSEC", bytes32("dsec"))
        );

        vm.prank(creator);
        (address token,,) = v1Factory.launch{value: fee}(
            "DivSec", "DSEC", "ipfs://dsec", predicted, 0, bytes32("dsec"), 0
        );
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.poolOf(token)));
        assertEq(address(pool), predicted);

        // Empty claims, unauthorized hooks, and disabled exclusion management revert
        vm.startPrank(alice);
        vm.expectRevert(IHolderDividendPool.NothingToClaim.selector);
        pool.claim();

        vm.expectRevert(IHolderDividendPool.OnlyLaunchToken.selector);
        pool.onTokenTransfer(alice, bob, 1);

        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.setExcludedContract(alice, true);

        vm.expectRevert(HolderDividendPool.ExclusionManagementDisabled.selector);
        pool.excludeV3Pool(alice);
        vm.stopPrank();

        // Same-block flash-loan / full-exit anti-sniping guard: buying and exiting before round close yields 0
        vm.prank(address(posManager));
        ERC20(token).transfer(alice, 1_000 ether);
        assertEq(pool.eligibleBalance(alice), 1_000 ether);

        vm.prank(alice);
        ERC20(token).transfer(bob, 1_000 ether);
        assertEq(pool.eligibleBalance(alice), 0);
        assertEq(pool.pendingRewards(alice), 0);
    }

    function testFuzz_Dividends_DustWeiRoundingConservation(uint96 stakeA, uint96 stakeB, uint96 rewardWei) public {
        uint256 sA = bound(uint256(stakeA), 1, 500_000_000 ether);
        uint256 sB = bound(uint256(stakeB), 1, 500_000_000 ether);
        uint256 rw = bound(uint256(rewardWei), 1, 50 ether);

        uint256 fee = v1Factory.launchFeeOKB();
        address predicted = dividendFactory.predictPool(
            v1Factory.predictToken(creator, "DustDiv", "DDIV", bytes32("ddiv"))
        );
        vm.prank(creator);
        (address token,,) = v1Factory.launch{value: fee}(
            "DustDiv", "DDIV", "ipfs://ddiv", predicted, 0, bytes32("ddiv"), 0
        );
        HolderDividendPool pool = HolderDividendPool(payable(dividendFactory.poolOf(token)));

        vm.startPrank(address(posManager));
        ERC20(token).transfer(alice, sA);
        ERC20(token).transfer(bob, sB);
        vm.stopPrank();

        // Hold for MIN_ROUND_DURATION then route native OKB fee through FeeRouter -> HolderDividendPool
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        vm.deal(address(lpLocker), rw);
        vm.prank(address(lpLocker));
        feeRouter.routeFee{value: rw}(token, address(pool));

        pool.syncRewards();

        uint256 pendA = pool.pendingRewards(alice);
        uint256 pendB = pool.pendingRewards(bob);
        (,,,,,, uint256 undistributed, uint256 totalReceived, uint256 totalClaimedBefore,) = pool.streamInfo();
        uint256 accountedBalance = totalReceived - totalClaimedBefore;

        assertLe(pendA + pendB, totalReceived, "Over-allocation detected");
        assertLe(pendA + pendB + undistributed, totalReceived + 1, "Accounting drift");
        assertEq(address(pool).balance, accountedBalance, "Balance mismatch");

        if (pendA > 0) {
            vm.prank(alice);
            pool.claim();
        }
        if (pendB > 0) {
            vm.prank(bob);
            pool.claim();
        }

        (,,,,,, uint256 undistAfter, uint256 recAfter, uint256 claimedAfter,) = pool.streamInfo();
        uint256 acctAfter = recAfter - claimedAfter;
        assertLe(claimedAfter, recAfter);
        assertEq(address(pool).balance, acctAfter);
        assertGe(address(pool).balance, undistAfter);
    }

    // =========================================================================
    // V2 UNISWAP V4 HOOKS & FACTORY SECURITY EDGE CASES
    // =========================================================================

    function _baseV2Params(bool holderDividends, bool editableProfile)
        internal
        view
        returns (IOKPadV2Factory.LaunchV2Params memory p)
    {
        address[] memory exempt = new address[](1);
        exempt[0] = exemptWallet;

        p = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(v2LaunchToken),
            quoteToken: address(v2QuoteToken),
            feeRecipient: creator,
            partnerFeeRecipient: partner,
            partnerFeeBps: 250,
            buyTaxBps: 200,
            sellTaxBps: 400,
            baseFeePips: 10_000,
            launchFeePips: 250_000,
            tickSpacing: 60,
            sqrtPriceX96: 79228162514264337593543950336,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Medium20s,
            modules: IOKPadV2Hook.HookModules({
                antiMev: true,
                autoBurn: true,
                deepenLp: true,
                autoBurnBps: 1_000,
                deepenLpBps: 1_000,
                antiMevMaxSwapBps: 500
            }),
            holderDividendsEnabled: holderDividends,
            editableProfile: editableProfile,
            metadataURI: "ipfs://v2-sec",
            exemptWallets: exempt
        });
    }

    function test_V2_AccessControl_OnlyPoolManagerOnlyFactoryOnlyDeployer() public {
        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        vm.prank(creator);
        (, PoolKey memory key,) = v2Factory.registerAndInitializePool(p);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
        ModifyLiquidityParams memory mlp =
            ModifyLiquidityParams({tickLower: -120, tickUpper: 120, liquidityDelta: -100, salt: bytes32(0)});

        vm.startPrank(attacker);

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        v2Hook.beforeInitialize(attacker, key, 79228162514264337593543950336);

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        v2Hook.beforeRemoveLiquidity(attacker, key, mlp, "");

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        v2Hook.beforeSwap(attacker, key, sp, "");

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        v2Hook.afterSwap(attacker, key, sp, V4DeltaLibrary.toBalanceDelta(-1 ether, 1 ether), "");

        vm.expectRevert(OKPadV2Hook.OnlyDeployer.selector);
        v2Hook.setFactory(attacker);

        vm.expectRevert(OKPadV2Hook.OnlyFactory.selector);
        v2Hook.registerPool(
            IOKPadV2Hook.RegisterPoolParams({
                poolId: PoolId.wrap(bytes32(uint256(1))),
                launchToken: address(v2LaunchToken),
                quoteToken: address(v2QuoteToken),
                creator: attacker,
                feeRecipient: attacker,
                partnerFeeRecipient: address(0),
                partnerFeeBps: 0,
                buyTaxBps: 0,
                sellTaxBps: 0,
                baseFeePips: 10_000,
                launchFeePips: 10_000,
                antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Off,
                modules: IOKPadV2Hook.HookModules(false, false, false, 0, 0, 0),
                holderDividendsEnabled: false,
                exemptWallets: new address[](0)
            })
        );

        vm.stopPrank();

        // Deployer cannot overwrite locked factory
        vm.expectRevert(OKPadV2Hook.FactoryAlreadyLocked.selector);
        v2Hook.setFactory(attacker);
    }

    function test_V2_PermanentLpLock_AlwaysRevertsViaPoolManager() public {
        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        vm.prank(creator);
        (, PoolKey memory key,) = v2Factory.registerAndInitializePool(p);

        ModifyLiquidityParams memory mlp =
            ModifyLiquidityParams({tickLower: -120, tickUpper: 120, liquidityDelta: -1, salt: bytes32(0)});

        vm.expectRevert(OKPadV2Hook.PermanentLpLock.selector);
        v4Pm.callBeforeRemoveLiquidity(key, creator, mlp, "");
    }

    function test_V2_BoundaryTax500Vs501_AndExemptWallets32Vs33() public {
        // 500 bps buy & sell + 32 exempt wallets succeed
        IOKPadV2Factory.LaunchV2Params memory okP = _baseV2Params(false, false);
        okP.buyTaxBps = 500;
        okP.sellTaxBps = 500;
        address[] memory w32 = new address[](32);
        for (uint256 i = 0; i < 32; i++) {
            w32[i] = address(uint160(0x2000 + i));
        }
        okP.exemptWallets = w32;
        vm.prank(creator);
        (PoolId okId,,) = v2Factory.registerAndInitializePool(okP);
        assertEq(v2Hook.exemptWalletCount(okId), 32);

        // 501 bps buy tax reverts
        IOKPadV2Factory.LaunchV2Params memory badBuy = _baseV2Params(false, false);
        badBuy.tickSpacing = 120;
        badBuy.buyTaxBps = 501;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TaxExceedsCap.selector);
        v2Factory.registerAndInitializePool(badBuy);

        // 501 bps sell tax reverts
        IOKPadV2Factory.LaunchV2Params memory badSell = _baseV2Params(false, false);
        badSell.tickSpacing = 180;
        badSell.sellTaxBps = 501;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TaxExceedsCap.selector);
        v2Factory.registerAndInitializePool(badSell);

        // 33 exempt wallets revert
        IOKPadV2Factory.LaunchV2Params memory badExempt = _baseV2Params(false, false);
        badExempt.tickSpacing = 200;
        address[] memory w33 = new address[](33);
        for (uint256 i = 0; i < 33; i++) {
            w33[i] = address(uint160(0x3000 + i));
        }
        badExempt.exemptWallets = w33;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TooManyExemptWallets.selector);
        v2Factory.registerAndInitializePool(badExempt);

        // Zero address in exempt list reverts
        IOKPadV2Factory.LaunchV2Params memory zeroExempt = _baseV2Params(false, false);
        zeroExempt.tickSpacing = 240;
        address[] memory wZero = new address[](1);
        wZero[0] = address(0);
        zeroExempt.exemptWallets = wZero;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.ZeroAddress.selector);
        v2Factory.registerAndInitializePool(zeroExempt);
    }

    /// @notice Regression test: attacker CANNOT spoof exemptWallet via hookData to bypass Anti-Snipe or Anti-MEV.
    function test_V2_HookDataSpoofingBlocked_CannotBypassAntiSnipeOrAntiMev() public {
        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        vm.prank(creator);
        (, PoolKey memory key,) = v2Factory.registerAndInitializePool(p);

        bytes memory spoofedExemptData = abi.encode(exemptWallet);

        // 1) Attacker tries oversized launch-token swap with hookData = abi.encode(exemptWallet) -> must revert AntiMevMaxSwapExceeded in afterSwap
        SwapParams memory bigSp = SwapParams({
            zeroForOne: true,
            amountSpecified: -int256(100 ether),
            sqrtPriceLimitX96: 0
        });
        BalanceDelta bigDelta = Currency.unwrap(key.currency0) == address(p.launchToken)
            ? V4DeltaLibrary.toBalanceDelta(60_000 ether, -100 ether)
            : V4DeltaLibrary.toBalanceDelta(-100 ether, 60_000 ether);
        vm.expectRevert(OKPadV2Hook.AntiMevMaxSwapExceeded.selector);
        v4Pm.callAfterSwap(key, attacker, bigSp, bigDelta, spoofedExemptData);

        // 2) Attacker swaps within size limit with hookData = abi.encode(exemptWallet) -> still pays launchFeePips
        SwapParams memory smallSp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
        (,, uint24 feeOverride) = v4Pm.callBeforeSwap(key, attacker, smallSp, spoofedExemptData);
        assertEq(feeOverride, uint24(250_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // 3) Attacker tries second swap in same block with spoofed hookData -> blocked by AntiMevSameBlockThrottle
        vm.expectRevert(OKPadV2Hook.AntiMevSameBlockThrottle.selector);
        v4Pm.callBeforeSwap(key, attacker, smallSp, spoofedExemptData);
    }

    /// @notice Regression test: attacker CANNOT grief victim's same-block throttle by encoding victim in hookData.
    function test_V2_HookDataSpoofingBlocked_CannotGriefVictimThrottle() public {
        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        vm.prank(creator);
        (, PoolKey memory key,) = v2Factory.registerAndInitializePool(p);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});

        // Attacker attempts to poison alice's _lastSwapBlock via hookData
        v4Pm.callBeforeSwap(key, attacker, sp, abi.encode(alice));

        // Alice can still swap cleanly in the exact same block
        (,, uint24 aliceFee) = v4Pm.callBeforeSwap(key, alice, sp, "");
        assertEq(aliceFee, uint24(250_000) | V4HookFlags.OVERRIDE_FEE_FLAG);
    }

    /// @notice Regression test: fee-on-transfer ERC-20 deposits remain 100% solvent across all claim buckets.
    function testFuzz_V2_FeeOnTransferTokenInsolvencyPrevented(uint96 rawDeposit) public {
        uint256 depositAmount = bound(uint256(rawDeposit), 1_000, 100_000 ether);

        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        vm.prank(creator);
        (PoolId id,,) = v2Factory.registerAndInitializePool(p);

        FeeOnTransferERC20 fot = new FeeOnTransferERC20();
        fot.mint(alice, depositAmount);

        vm.startPrank(alice);
        fot.approve(address(v2Hook), depositAmount);
        v2Hook.depositAndAccrueFee(id, address(fot), depositAmount);
        vm.stopPrank();

        uint256 c = v2Hook.claimableCreator(id, address(fot));
        uint256 t = v2Hook.claimableTreasury(id, address(fot));
        uint256 pt = v2Hook.claimablePartner(id, address(fot));
        uint256 b = v2Hook.claimableBuyback(id, address(fot));
        uint256 d = v2Hook.claimableDeepenLp(id, address(fot));

        // Exact solvency: hook balance equals sum of all claimable buckets
        assertEq(fot.balanceOf(address(v2Hook)), c + t + pt + b + d);

        // Every claimant can withdraw their full claimable share without reverting
        if (c > 0) {
            vm.prank(creator);
            v2Hook.claimCreatorFees(id, address(fot));
        }
        if (t > 0) {
            vm.prank(treasury);
            v2Hook.claimTreasuryFees(id, address(fot));
        }
        if (pt > 0) {
            vm.prank(partner);
            v2Hook.claimPartnerFees(id, address(fot));
        }
        if (b > 0) {
            vm.prank(buybackVault);
            v2Hook.claimBuybackFees(id, address(fot));
        }
        if (d > 0) {
            vm.prank(buybackVault);
            v2Hook.claimDeepenLpFees(id, address(fot));
        }

        assertEq(fot.balanceOf(address(v2Hook)), 0);
    }

    /// @notice Regression test: when holderDividendsEnabled is true, anyone can settle creator fees strictly
    ///         to the immutable HolderDividendPool so an inactive creator cannot trap holder dividends.
    function test_V2_HolderDividendsClaimCreatorFees_PermissionlessSettlement() public {
        // Pool 1: holderDividendsEnabled = true -> permissionless push strictly to dividend pool
        IOKPadV2Factory.LaunchV2Params memory pDiv = _baseV2Params(true, false);
        vm.prank(creator);
        (PoolId divId,,) = v2Factory.registerAndInitializePool(pDiv);

        address divPool = v2Hook.getPoolConfig(divId).feeRecipient;
        v2QuoteToken.mint(alice, 1_000 ether);
        vm.startPrank(alice);
        v2QuoteToken.approve(address(v2Hook), 1_000 ether);
        v2Hook.depositAndAccrueFee(divId, address(v2QuoteToken), 1_000 ether);
        vm.stopPrank();

        uint256 expectedCreator = v2Hook.claimableCreator(divId, address(v2QuoteToken));
        assertGt(expectedCreator, 0);

        // Random third party (bob) triggers settlement; tokens go strictly to divPool, never to bob
        vm.prank(bob);
        uint256 settled = v2Hook.claimCreatorFees(divId, address(v2QuoteToken));
        assertEq(settled, expectedCreator);
        assertEq(v2QuoteToken.balanceOf(divPool), expectedCreator);
        assertEq(v2QuoteToken.balanceOf(bob), 0);

        // Pool 2: holderDividendsEnabled = false -> unauthorized third party still reverts
        IOKPadV2Factory.LaunchV2Params memory pDirect = _baseV2Params(false, false);
        pDirect.tickSpacing = 120;
        vm.prank(creator);
        (PoolId directId,,) = v2Factory.registerAndInitializePool(pDirect);

        v2QuoteToken.mint(alice, 1_000 ether);
        vm.startPrank(alice);
        v2QuoteToken.approve(address(v2Hook), 1_000 ether);
        v2Hook.depositAndAccrueFee(directId, address(v2QuoteToken), 1_000 ether);
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert(OKPadV2Hook.UnauthorizedClaim.selector);
        v2Hook.claimCreatorFees(directId, address(v2QuoteToken));
    }

    function test_V2_ZeroAmountDepositAndImmutableProfileGuards() public {
        IOKPadV2Factory.LaunchV2Params memory pImm = _baseV2Params(false, false);
        vm.prank(creator);
        (PoolId immId,,) = v2Factory.registerAndInitializePool(pImm);

        vm.expectRevert(OKPadV2Hook.ZeroAmount.selector);
        v2Hook.depositAndAccrueFee(immId, address(v2QuoteToken), 0);

        vm.prank(creator);
        vm.expectRevert(OKPadV2Factory.ProfileImmutable.selector);
        v2Factory.updateMetadataURI(immId, "ipfs://cannot-change");

        IOKPadV2Factory.LaunchV2Params memory pEd = _baseV2Params(false, true);
        pEd.tickSpacing = 120;
        vm.prank(creator);
        (PoolId edId,,) = v2Factory.registerAndInitializePool(pEd);

        vm.prank(attacker);
        vm.expectRevert(OKPadV2Factory.Unauthorized.selector);
        v2Factory.updateMetadataURI(edId, "ipfs://hijack");
    }

    function testFuzz_V2_DustWeiFeeSplitConservation(
        uint96 rawFee,
        uint16 rawBurnBps,
        uint16 rawDeepenBps,
        uint16 rawPartnerBps
    ) public {
        uint256 feeAmount = bound(uint256(rawFee), 1, 100_000 ether);
        uint16 burnBps = uint16(bound(uint256(rawBurnBps), 0, 2_500));
        uint16 deepenBps = uint16(bound(uint256(rawDeepenBps), 0, 2_500));
        uint16 partnerBps = uint16(bound(uint256(rawPartnerBps), 0, 500));

        IOKPadV2Factory.LaunchV2Params memory p = _baseV2Params(false, false);
        p.partnerFeeBps = partnerBps;
        p.modules.autoBurn = burnBps > 0;
        p.modules.deepenLp = deepenBps > 0;
        p.modules.autoBurnBps = burnBps;
        p.modules.deepenLpBps = deepenBps;

        vm.prank(creator);
        (PoolId id,,) = v2Factory.registerAndInitializePool(p);

        v2QuoteToken.mint(alice, feeAmount);
        vm.startPrank(alice);
        v2QuoteToken.approve(address(v2Hook), feeAmount);
        v2Hook.depositAndAccrueFee(id, address(v2QuoteToken), feeAmount);
        vm.stopPrank();

        IOKPadV2Hook.PoolFeeAccounting memory acc = v2Hook.getPoolAccounting(id);
        uint256 totalOut = acc.creatorFeesAccrued + acc.treasuryFeesAccrued + acc.partnerFeesAccrued
            + acc.buybackFeesAccrued + acc.autoBurnAccrued + acc.deepenLpAccrued;
        assertEq(totalOut, feeAmount, "V2 dust wei conservation broken");
    }
}
