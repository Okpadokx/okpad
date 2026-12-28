// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    SwapParams,
    BalanceDelta,
    IHooks,
    V4HookFlags,
    V4PoolIdLibrary,
    V4DeltaLibrary
} from "../../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../../src/v2/OKPadV2Factory.sol";
import {MockERC20V2, MockV4PoolManager, MockHolderDividendFactoryV2} from "./OKPadV2Hook.t.sol";

/// @title OKPadV2AntiSniperTest
/// @notice Exhaustive unit & fuzz test suite for OKPad V2 Anti-Sniper Opening Fee Decay.
contract OKPadV2AntiSniperTest is Test {
    using V4PoolIdLibrary for PoolKey;

    MockV4PoolManager internal pm;
    MockHolderDividendFactoryV2 internal dividendFactory;
    OKPadV2Hook internal hook;
    OKPadV2Factory internal factory;

    MockERC20V2 internal quoteToken;

    address internal treasury = address(0x7EA5001);
    address internal buybackVault = address(0xB07BAC4);
    address internal feeRouter = address(0xFEE2001);
    address internal creator = address(0xC2EA702);
    address internal trader = address(0x72AD32);
    address internal exemptWallet = address(0xE1E0971);
    address internal attacker = address(0xBAD0001);

    uint160 internal constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    function setUp() public {
        vm.warp(1_750_000_000);
        pm = new MockV4PoolManager();
        dividendFactory = new MockHolderDividendFactoryV2();

        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(address(pm), treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(initCode);

        bytes32 salt;
        bool found;
        for (uint256 i = 0; i < 200_000; i++) {
            salt = bytes32(i);
            address predicted =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))));
            if (V4HookFlags.hasExactPermissions(predicted, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS)) {
                found = true;
                break;
            }
        }
        assertTrue(found, "Failed to mine V4 hook salt");

        hook = new OKPadV2Hook{salt: salt}(address(pm), treasury, buybackVault, address(0));
        factory = new OKPadV2Factory(address(pm), address(hook), feeRouter, address(dividendFactory));
        hook.setFactory(address(factory));

        quoteToken = new MockERC20V2("Wrapped OKB", "WOKB", 1_000_000_000 ether);
    }

    function _newLaunchToken(string memory sym) internal returns (MockERC20V2) {
        return new MockERC20V2(sym, sym, 1_000_000_000 ether);
    }

    function _baseLaunchParams(address launchToken, bool holderDividends, address[] memory exempt)
        internal
        view
        returns (IOKPadV2Factory.LaunchV2Params memory)
    {
        return IOKPadV2Factory.LaunchV2Params({
            launchToken: launchToken,
            quoteToken: address(quoteToken),
            feeRecipient: creator,
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 0,
            sellTaxBps: 0,
            baseFeePips: 10_000, // 1.00% = BASE_FEE_BPS (100 bps)
            launchFeePips: 0,
            tickSpacing: 60,
            sqrtPriceX96: SQRT_PRICE_1_1,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Off,
            modules: IOKPadV2Hook.HookModules({
                antiMev: false,
                autoBurn: false,
                deepenLp: false,
                autoBurnBps: 0,
                deepenLpBps: 0,
                antiMevMaxSwapBps: 0
            }),
            holderDividendsEnabled: holderDividends,
            editableProfile: false,
            metadataURI: "ipfs://okpad-antisniper-test",
            exemptWallets: exempt
        });
    }

    // -------------------------------------------------------------------------
    // Unit Tests
    // -------------------------------------------------------------------------

    function test_DisabledMode_FlatOnePercentFromBlock1() public {
        MockERC20V2 token = _newLaunchToken("FLAT");
        address[] memory exempt = new address[](0);
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);
        p.baseFeePips = 0; // 0 normalizes to standard flat 1% (BASE_FEE_BPS = 100)

        IOKPadV2Hook.AntiSniperParams memory antiSniper =
            IOKPadV2Hook.AntiSniperParams({enabled: false, openingFeeBps: 0, decayDurationSeconds: 0});

        uint64 t0 = uint64(block.timestamp);
        vm.prank(creator);
        (PoolId poolId, PoolKey memory key,) = factory.registerAndInitializePoolWithAntiSniper(p, antiSniper);

        IOKPadV2Hook.AntiSniperConfig memory cfg = hook.getAntiSniperConfig(poolId);
        assertFalse(cfg.enabled);
        assertEq(cfg.openingFeeBps, 100);
        assertEq(cfg.baseFeeBps, 100);
        assertEq(cfg.decayDurationSeconds, 0);
        assertEq(cfg.launchTimestamp, t0);
        assertEq(cfg.decayEndTimestamp, t0);

        assertEq(hook.currentSwapFeeBps(poolId), 100);
        assertEq(hook.antiSniperTimeRemaining(poolId), 0);
        assertEq(hook.quoteEffectiveFeePips(poolId, trader, t0), 10_000);
        assertEq(hook.quoteEffectiveFeePips(poolId, trader, t0 + 1), 10_000);
        assertEq(hook.quoteEffectiveFeePips(poolId, trader, t0 + 10_000), 10_000);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -10 ether, sqrtPriceLimitX96: 0});
        (bytes4 sel,, uint24 feeOverride) = pm.callBeforeSwap(key, trader, sp, "");
        assertEq(sel, IHooks.beforeSwap.selector);
        assertEq(feeOverride, uint24(10_000) | V4HookFlags.OVERRIDE_FEE_FLAG);
    }

    function test_EnabledMode_ExactLinearDecayCheckpoints() public {
        MockERC20V2 token = _newLaunchToken("DECAY");
        address[] memory exempt = new address[](0);
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);

        // 95% opening fee decaying linearly to 1% over 100 seconds
        IOKPadV2Hook.AntiSniperParams memory antiSniper =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 9_500, decayDurationSeconds: 100});

        uint64 t0 = uint64(block.timestamp);
        vm.prank(creator);
        (PoolId poolId, PoolKey memory key,) = factory.registerAndInitializePoolWithAntiSniper(p, antiSniper);

        IOKPadV2Hook.AntiSniperConfig memory cfg = hook.getAntiSniperConfig(poolId);
        assertTrue(cfg.enabled);
        assertEq(cfg.openingFeeBps, 9_500);
        assertEq(cfg.baseFeeBps, 100);
        assertEq(cfg.decayDurationSeconds, 100);
        assertEq(cfg.launchTimestamp, t0);
        assertEq(cfg.decayEndTimestamp, t0 + 100);

        // t = 0 (elapsed == 0): 9500 bps = 950,000 pips
        assertEq(hook.currentSwapFeeBps(poolId), 9_500);
        assertEq(hook.antiSniperTimeRemaining(poolId), 100);
        assertEq(hook.quoteEffectiveFeePips(poolId, trader, t0), 950_000);
        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
        (,, uint24 feeAt0) = pm.callBeforeSwap(key, trader, sp, "");
        assertEq(feeAt0, uint24(950_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // Midpoint: t = t0 + 50 -> 9500 - ((9500 - 100) * 50) / 100 = 4800 bps = 480,000 pips
        vm.warp(t0 + 50);
        assertEq(hook.currentSwapFeeBps(poolId), 4_800);
        assertEq(hook.antiSniperTimeRemaining(poolId), 50);
        (,, uint24 feeAtMid) = pm.callBeforeSwap(key, trader, sp, "");
        assertEq(feeAtMid, uint24(480_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // t = duration - 1 (t0 + 99) -> 9500 - (9400 * 99) / 100 = 9500 - 9306 = 194 bps = 19,400 pips
        vm.warp(t0 + 99);
        assertEq(hook.currentSwapFeeBps(poolId), 194);
        assertEq(hook.antiSniperTimeRemaining(poolId), 1);
        (,, uint24 feeAt99) = pm.callBeforeSwap(key, trader, sp, "");
        assertEq(feeAt99, uint24(19_400) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // t = duration (t0 + 100) -> BASE_FEE_BPS = 100 bps = 10,000 pips
        vm.warp(t0 + 100);
        assertEq(hook.currentSwapFeeBps(poolId), 100);
        assertEq(hook.antiSniperTimeRemaining(poolId), 0);
        (,, uint24 feeAtEnd) = pm.callBeforeSwap(key, trader, sp, "");
        assertEq(feeAtEnd, uint24(10_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // t = duration + 1000 -> flat 100 bps forever
        vm.warp(t0 + 1_100);
        assertEq(hook.currentSwapFeeBps(poolId), 100);
        assertEq(hook.antiSniperTimeRemaining(poolId), 0);
        assertEq(hook.quoteEffectiveFeePips(poolId, trader, t0 + 365 days), 10_000);
    }

    function test_EnabledMode_ExactBoundaryValues_MinAndMax() public {
        address[] memory exempt = new address[](0);

        // Max allowed: 9900 bps (99%) over 120s (MAX_DECAY_DURATION)
        MockERC20V2 maxToken = _newLaunchToken("MAXAS");
        IOKPadV2Factory.LaunchV2Params memory pMax = _baseLaunchParams(address(maxToken), false, exempt);
        IOKPadV2Hook.AntiSniperParams memory maxAS =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 9_900, decayDurationSeconds: 120});

        uint64 t0 = uint64(block.timestamp);
        vm.prank(creator);
        (PoolId maxId,,) = factory.registerAndInitializePoolWithAntiSniper(pMax, maxAS);
        assertEq(hook.currentSwapFeeBps(maxId), 9_900);
        assertEq(hook.quoteEffectiveFeePips(maxId, trader, t0), 990_000); // strictly < 1_000_000 V4 max
        assertEq(hook.quoteAntiSniperFeeBps(maxId, t0 + 120), 100);

        // Min allowed: 100 bps (BASE_FEE_BPS) over 5s (MIN_DECAY_DURATION)
        MockERC20V2 minToken = _newLaunchToken("MINAS");
        IOKPadV2Factory.LaunchV2Params memory pMin = _baseLaunchParams(address(minToken), false, exempt);
        IOKPadV2Hook.AntiSniperParams memory minAS =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 100, decayDurationSeconds: 5});

        vm.prank(creator);
        (PoolId minId,,) = factory.registerAndInitializePoolWithAntiSniper(pMin, minAS);
        assertEq(hook.currentSwapFeeBps(minId), 100);
        assertEq(hook.quoteAntiSniperFeeBps(minId, t0 + 2), 100);
        assertEq(hook.quoteAntiSniperFeeBps(minId, t0 + 5), 100);
    }

    function test_InvalidConfigReverts() public {
        address[] memory exempt = new address[](0);
        MockERC20V2 token = _newLaunchToken("BAD");
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);

        // 1. openingFeeBps > MAX_OPENING_FEE_BPS (9900)
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperFee.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 9_901, decayDurationSeconds: 30})
        );

        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperFee.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 10_000, decayDurationSeconds: 30})
        );

        // 2. openingFeeBps < BASE_FEE_BPS (100) when enabled
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperFee.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 99, decayDurationSeconds: 30})
        );

        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperFee.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 0, decayDurationSeconds: 30})
        );

        // 3. decayDurationSeconds > MAX_DECAY_DURATION (120) — prevents honeypot!
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperDuration.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 121})
        );

        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperDuration.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 3_600})
        );

        // 4. decayDurationSeconds < MIN_DECAY_DURATION (5) when enabled
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperDuration.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 4})
        );

        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperDuration.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 0})
        );

        // 5. Disabled mode with non-zero openingFeeBps or decayDurationSeconds
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperConfig.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: false, openingFeeBps: 500, decayDurationSeconds: 0})
        );

        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperConfig.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: false, openingFeeBps: 0, decayDurationSeconds: 30})
        );

        // 6. Dual-mode conflict (preset antiSnipeMode != Off alongside custom antiSniper)
        p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Medium20s;
        vm.expectRevert(OKPadV2Hook.InvalidAntiSniperConfig.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 30})
        );

        // 7. Non-standard baseFeePips
        p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Off;
        p.baseFeePips = 3_000;
        vm.expectRevert(OKPadV2Hook.InvalidFeeConfig.selector);
        factory.registerAndInitializePoolWithAntiSniper(
            p, IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 30})
        );
    }

    function test_Immutability_CannotReRegisterReInitializeOrBypassFactory() public {
        address[] memory exempt = new address[](0);
        MockERC20V2 token = _newLaunchToken("IMMUT");
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);
        IOKPadV2Hook.AntiSniperParams memory asParams =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 30});

        uint64 t0 = uint64(block.timestamp);
        vm.prank(creator);
        (PoolId poolId, PoolKey memory key,) = factory.registerAndInitializePoolWithAntiSniper(p, asParams);

        // Cannot re-register same pool
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.PoolAlreadyRegistered.selector);
        factory.registerAndInitializePoolWithAntiSniper(p, asParams);

        // Cannot re-initialize via PoolManager to reset launchTimestamp
        vm.warp(t0 + 1_000);
        vm.prank(address(pm));
        vm.expectRevert(OKPadV2Hook.PoolAlreadyInitialized.selector);
        hook.beforeInitialize(address(factory), key, SQRT_PRICE_1_1);

        // Attacker / creator cannot call registerPoolWithAntiSniper directly on hook
        IOKPadV2Hook.RegisterPoolParams memory raw = IOKPadV2Hook.RegisterPoolParams({
            poolId: poolId,
            launchToken: address(token),
            quoteToken: address(quoteToken),
            creator: attacker,
            feeRecipient: attacker,
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 0,
            sellTaxBps: 0,
            baseFeePips: 10_000,
            launchFeePips: 500_000,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Off,
            modules: p.modules,
            holderDividendsEnabled: false,
            exemptWallets: exempt
        });
        vm.prank(attacker);
        vm.expectRevert(OKPadV2Hook.OnlyFactory.selector);
        hook.registerPoolWithAntiSniper(raw, asParams);

        // Config remains completely unchanged forever
        IOKPadV2Hook.AntiSniperConfig memory cfg = hook.getAntiSniperConfig(poolId);
        assertTrue(cfg.enabled);
        assertEq(cfg.openingFeeBps, 5_000);
        assertEq(cfg.decayDurationSeconds, 30);
        assertEq(cfg.launchTimestamp, t0);
        assertEq(cfg.decayEndTimestamp, t0 + 30);
        assertEq(hook.currentSwapFeeBps(poolId), 100);
    }

    function test_FeeAccounting_70_10_20_And_HolderDividends_ZeroDust() public {
        address[] memory exempt = new address[](0);

        // Case A: Standard creator recipient (70% creator, 10% treasury, 20% buyback)
        MockERC20V2 tokenA = _newLaunchToken("FEEA");
        IOKPadV2Factory.LaunchV2Params memory pA = _baseLaunchParams(address(tokenA), false, exempt);
        IOKPadV2Hook.AntiSniperParams memory asA =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 5_000, decayDurationSeconds: 60});

        vm.prank(creator);
        (PoolId idA, PoolKey memory keyA,) = factory.registerAndInitializePoolWithAntiSniper(pA, asA);

        // Simulate swap at t=0 (50% opening fee on 100 ether notional = 50 ether fee)
        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -100 ether, sqrtPriceLimitX96: 0});
        pm.callBeforeSwap(keyA, trader, sp, "");
        pm.callAfterSwap(keyA, trader, sp, BalanceDelta.wrap(0), "");

        // afterSwap emits telemetry without adding unbacked phantom fees
        assertEq(hook.getPoolAccounting(idA).totalFeesAccrued, 0);

        // Settle real ERC-20 fees through depositAndAccrueFee and verify exact 70/10/20 accounting + dust conservation
        uint256 depositAmt = 50 ether + 7; // odd wei to test dust conservation
        quoteToken.mint(trader, depositAmt);
        vm.startPrank(trader);
        quoteToken.approve(address(hook), depositAmt);
        hook.depositAndAccrueFee(idA, address(quoteToken), depositAmt);
        vm.stopPrank();

        IOKPadV2Hook.PoolFeeAccounting memory accA = hook.getPoolAccounting(idA);
        assertEq(accA.totalFeesAccrued, depositAmt);
        assertEq(accA.creatorFeesAccrued + accA.treasuryFeesAccrued + accA.buybackFeesAccrued, depositAmt);

        vm.prank(creator);
        uint256 cClaimed = hook.claimCreatorFees(idA, address(quoteToken));
        vm.prank(treasury);
        uint256 tClaimed = hook.claimTreasuryFees(idA, address(quoteToken));
        vm.prank(buybackVault);
        uint256 bClaimed = hook.claimBuybackFees(idA, address(quoteToken));

        assertEq(cClaimed + tClaimed + bClaimed, depositAmt, "Exact wei conservation failed");
        assertEq(quoteToken.balanceOf(address(hook)), 0, "Stuck dust in hook");

        // Case B: Binary Holder Dividends enabled (100% of 70% share -> HolderDividendPool)
        MockERC20V2 tokenB = _newLaunchToken("FEEB");
        IOKPadV2Factory.LaunchV2Params memory pB = _baseLaunchParams(address(tokenB), true, exempt);
        vm.prank(creator);
        (PoolId idB,,) = factory.registerAndInitializePoolWithAntiSniper(pB, asA);

        address expectedDivPool = dividendFactory.predictPool(address(tokenB));
        assertEq(hook.getPoolConfig(idB).feeRecipient, expectedDivPool);

        quoteToken.mint(trader, 100 ether);
        vm.startPrank(trader);
        quoteToken.approve(address(hook), 100 ether);
        hook.depositAndAccrueFee(idB, address(quoteToken), 100 ether);
        vm.stopPrank();

        // Permissionless claim pushes 100% of 70% share directly to HolderDividendPool
        vm.prank(attacker);
        uint256 divClaimed = hook.claimCreatorFees(idB, address(quoteToken));
        assertEq(divClaimed, 70 ether);
        assertEq(quoteToken.balanceOf(expectedDivPool), 70 ether);

        vm.prank(treasury);
        hook.claimTreasuryFees(idB, address(quoteToken));
        vm.prank(buybackVault);
        hook.claimBuybackFees(idB, address(quoteToken));
        assertEq(quoteToken.balanceOf(address(hook)), 0, "Stuck dust in hook (dividends)");
    }

    function test_ExemptWalletAndHookDataSpoofProtection() public {
        address[] memory exempt = new address[](1);
        exempt[0] = exemptWallet;

        MockERC20V2 token = _newLaunchToken("EXMP");
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);
        IOKPadV2Hook.AntiSniperParams memory asParams =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 8_000, decayDurationSeconds: 60});

        vm.prank(creator);
        (PoolId poolId, PoolKey memory key,) = factory.registerAndInitializePoolWithAntiSniper(p, asParams);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});

        // Exempt wallet pays base 1% (10,000 pips) even at t=0
        (,, uint24 exemptFee) = pm.callBeforeSwap(key, exemptWallet, sp, "");
        assertEq(exemptFee, uint24(10_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

        // Non-exempt attacker attempting to spoof exemptWallet in hookData STILL pays 80% (800,000 pips)
        (,, uint24 spoofFee) = pm.callBeforeSwap(key, attacker, sp, abi.encode(exemptWallet));
        assertEq(spoofFee, uint24(800_000) | V4HookFlags.OVERRIDE_FEE_FLAG);
        assertEq(hook.currentSwapFeeBps(poolId), 8_000);
    }

    function test_UnregisteredPoolReverts() public {
        PoolId unknown = PoolId.wrap(keccak256("unknown-pool"));
        vm.expectRevert(OKPadV2Hook.PoolNotRegistered.selector);
        hook.getAntiSniperConfig(unknown);

        vm.expectRevert(OKPadV2Hook.PoolNotRegistered.selector);
        hook.currentSwapFeeBps(unknown);

        vm.expectRevert(OKPadV2Hook.PoolNotRegistered.selector);
        hook.quoteAntiSniperFeeBps(unknown, block.timestamp);

        vm.expectRevert(OKPadV2Hook.PoolNotRegistered.selector);
        hook.antiSniperTimeRemaining(unknown);
    }

    // -------------------------------------------------------------------------
    // Fuzz Tests (run with --fuzz-runs 1000+)
    // -------------------------------------------------------------------------

    function testFuzz_ComputeAntiSniperFeeBps_MonotonicityBoundsNoOverflow(
        uint16 rawOpeningFeeBps,
        uint64 rawDecayDuration,
        uint64 rawLaunchTs,
        uint64 rawDt1,
        uint64 rawDt2
    ) public view {
        uint16 openingFeeBps = uint16(bound(rawOpeningFeeBps, hook.BASE_FEE_BPS(), hook.MAX_OPENING_FEE_BPS()));
        uint64 decayDuration = uint64(bound(rawDecayDuration, hook.MIN_DECAY_DURATION(), hook.MAX_DECAY_DURATION()));
        uint64 launchTs = uint64(bound(rawLaunchTs, 1, type(uint64).max - 100_000));

        uint256 dt1 = bound(rawDt1, 0, 500);
        uint256 dt2 = bound(rawDt2, 0, 500);
        if (dt1 > dt2) {
            (dt1, dt2) = (dt2, dt1);
        }

        uint256 t1 = uint256(launchTs) + dt1;
        uint256 t2 = uint256(launchTs) + dt2;

        uint16 fee0 = hook.computeAntiSniperFeeBps(openingFeeBps, decayDuration, launchTs, launchTs);
        uint16 fee1 = hook.computeAntiSniperFeeBps(openingFeeBps, decayDuration, launchTs, t1);
        uint16 fee2 = hook.computeAntiSniperFeeBps(openingFeeBps, decayDuration, launchTs, t2);
        uint16 feeEnd =
            hook.computeAntiSniperFeeBps(openingFeeBps, decayDuration, launchTs, uint256(launchTs) + decayDuration);
        uint16 feeMax = hook.computeAntiSniperFeeBps(openingFeeBps, decayDuration, launchTs, type(uint256).max);

        // Exact endpoints
        assertEq(fee0, openingFeeBps, "t=0 must equal openingFeeBps");
        assertEq(feeEnd, hook.BASE_FEE_BPS(), "t=duration must equal BASE_FEE_BPS");
        assertEq(feeMax, hook.BASE_FEE_BPS(), "t=uint256.max must equal BASE_FEE_BPS without overflow");

        // Strict bounds
        assertGe(fee1, hook.BASE_FEE_BPS(), "fee1 below BASE_FEE_BPS");
        assertLe(fee1, openingFeeBps, "fee1 above openingFeeBps");
        assertGe(fee2, hook.BASE_FEE_BPS(), "fee2 below BASE_FEE_BPS");
        assertLe(fee2, openingFeeBps, "fee2 above openingFeeBps");

        // Strict monotonicity: fee(t2) <= fee(t1) for t2 >= t1
        assertLe(fee2, fee1, "Anti-sniper decay violated monotonicity");
    }

    function testFuzz_SwapAndDepositFeeConservation_ZeroStuckDust(
        uint16 rawOpeningFeeBps,
        uint64 rawDecayDuration,
        uint64 rawElapsed,
        uint96 rawFeeAmount,
        bool holderDividends
    ) public {
        uint16 openingFeeBps = uint16(bound(rawOpeningFeeBps, hook.BASE_FEE_BPS(), hook.MAX_OPENING_FEE_BPS()));
        uint64 decayDuration = uint64(bound(rawDecayDuration, hook.MIN_DECAY_DURATION(), hook.MAX_DECAY_DURATION()));
        uint256 elapsed = bound(rawElapsed, 0, 300);
        uint256 feeAmount = bound(rawFeeAmount, 1, 10_000_000 ether);

        MockERC20V2 token = _newLaunchToken("FUZZ");
        address[] memory exempt = new address[](0);
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), holderDividends, exempt);
        IOKPadV2Hook.AntiSniperParams memory asParams = IOKPadV2Hook.AntiSniperParams({
            enabled: true,
            openingFeeBps: openingFeeBps,
            decayDurationSeconds: decayDuration
        });

        uint64 t0 = uint64(block.timestamp);
        vm.prank(creator);
        (PoolId poolId, PoolKey memory key,) = factory.registerAndInitializePoolWithAntiSniper(p, asParams);

        vm.warp(t0 + elapsed);

        uint16 liveBps = hook.currentSwapFeeBps(poolId);
        assertGe(liveBps, hook.BASE_FEE_BPS());
        assertLe(liveBps, openingFeeBps);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -10 ether, sqrtPriceLimitX96: 0});
        (,, uint24 feeOverride) = pm.callBeforeSwap(key, trader, sp, "");
        uint24 strippedFee = feeOverride & ~V4HookFlags.OVERRIDE_FEE_FLAG;
        assertEq(strippedFee, uint24(uint256(liveBps) * 100));
        assertLt(strippedFee, 1_000_000, "Must stay strictly below V4 MAX_LP_FEE");

        // Deposit fuzzed fee amount and verify zero stuck dust
        quoteToken.mint(trader, feeAmount);
        vm.startPrank(trader);
        quoteToken.approve(address(hook), feeAmount);
        hook.depositAndAccrueFee(poolId, address(quoteToken), feeAmount);
        vm.stopPrank();

        IOKPadV2Hook.PoolFeeAccounting memory acc = hook.getPoolAccounting(poolId);
        assertEq(
            acc.creatorFeesAccrued + acc.treasuryFeesAccrued + acc.partnerFeesAccrued + acc.buybackFeesAccrued
                + acc.autoBurnAccrued + acc.deepenLpAccrued,
            acc.totalFeesAccrued,
            "Accounting sum mismatch"
        );

        uint256 claimed;
        if (hook.claimableCreator(poolId, address(quoteToken)) > 0) {
            vm.prank(creator);
            claimed += hook.claimCreatorFees(poolId, address(quoteToken));
        }
        if (hook.claimableTreasury(poolId, address(quoteToken)) > 0) {
            vm.prank(treasury);
            claimed += hook.claimTreasuryFees(poolId, address(quoteToken));
        }
        if (hook.claimableBuyback(poolId, address(quoteToken)) > 0) {
            vm.prank(buybackVault);
            claimed += hook.claimBuybackFees(poolId, address(quoteToken));
        }

        assertEq(claimed, feeAmount, "Claimed sum != deposited fee");
        assertEq(quoteToken.balanceOf(address(hook)), 0, "Stuck dust remaining in hook");
    }

    function testFuzz_InvalidAntiSniperParamsAlwaysRevert(uint16 openingFeeBps, uint64 decayDuration) public {
        bool badFee = openingFeeBps < hook.BASE_FEE_BPS() || openingFeeBps > hook.MAX_OPENING_FEE_BPS();
        bool badDur = decayDuration < hook.MIN_DECAY_DURATION() || decayDuration > hook.MAX_DECAY_DURATION();
        vm.assume(badFee || badDur);

        MockERC20V2 token = _newLaunchToken("REVT");
        address[] memory exempt = new address[](0);
        IOKPadV2Factory.LaunchV2Params memory p = _baseLaunchParams(address(token), false, exempt);

        vm.expectRevert();
        factory.registerAndInitializePoolWithAntiSniper(
            p,
            IOKPadV2Hook.AntiSniperParams({
                enabled: true,
                openingFeeBps: openingFeeBps,
                decayDurationSeconds: decayDuration
            })
        );
    }
}
