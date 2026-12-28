// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    ModifyLiquidityParams,
    SwapParams,
    BalanceDelta,
    BeforeSwapDelta,
    IHooks,
    V4HookFlags,
    V4PoolIdLibrary,
    V4DeltaLibrary
} from "../../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../../src/v2/OKPadV2Factory.sol";

contract MockERC20V2 is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 supply_) ERC20(name_, symbol_) {
        _mint(msg.sender, supply_);
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockV4PoolManager {
    using V4PoolIdLibrary for PoolKey;

    mapping(PoolId => bool) public initialized;

    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick) {
        bytes4 sel = key.hooks.beforeInitialize(msg.sender, key, sqrtPriceX96);
        require(sel == IHooks.beforeInitialize.selector, "bad beforeInitialize selector");
        initialized[key.toId()] = true;
        return 0;
    }

    function callBeforeSwap(PoolKey calldata key, address sender, SwapParams calldata params, bytes calldata hookData)
        external
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        return key.hooks.beforeSwap(sender, key, params, hookData);
    }

    function callAfterSwap(
        PoolKey calldata key,
        address sender,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external returns (bytes4, int128) {
        return key.hooks.afterSwap(sender, key, params, delta, hookData);
    }

    function callBeforeRemoveLiquidity(
        PoolKey calldata key,
        address sender,
        ModifyLiquidityParams calldata params,
        bytes calldata hookData
    ) external returns (bytes4) {
        return key.hooks.beforeRemoveLiquidity(sender, key, params, hookData);
    }
}

contract MockHolderDividendFactoryV2 {
    mapping(address => address) public poolOf;

    function predictPool(address launchToken) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("okpad-v2-div-pool", launchToken)))));
    }

    function ensurePool(address launchToken) external returns (address pool) {
        pool = poolOf[launchToken];
        if (pool == address(0)) {
            pool = predictPool(launchToken);
            poolOf[launchToken] = pool;
        }
    }
}

contract OKPadV2HookTest is Test {
    using V4PoolIdLibrary for PoolKey;

    MockV4PoolManager internal pm;
    MockHolderDividendFactoryV2 internal dividendFactory;
    OKPadV2Hook internal hook;
    OKPadV2Factory internal factory;

    MockERC20V2 internal launchToken;
    MockERC20V2 internal quoteToken;

    address internal treasury = address(0x7EA5001);
    address internal buybackVault = address(0xB07BAC4);
    address internal feeRouter = address(0xFEE2001);
    address internal creator = address(0xC2EA702);
    address internal partner = address(0x9A27E21);
    address internal trader = address(0x72AD32);
    address internal exemptWallet = address(0xE1E0971);

    uint160 internal constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    function setUp() public {
        vm.warp(1_700_000_000);
        pm = new MockV4PoolManager();
        dividendFactory = new MockHolderDividendFactoryV2();

        // Deploy OKPadV2Hook via CREATE2 with real mined Uniswap V4 permission bits (0x22C0)
        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(address(pm), treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(initCode);

        bytes32 salt;
        address predicted;
        bool found;
        for (uint256 i = 0; i < 200_000; i++) {
            salt = bytes32(i);
            predicted = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))));
            if (V4HookFlags.hasExactPermissions(predicted, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS)) {
                found = true;
                break;
            }
        }
        assertTrue(found, "Failed to mine V4 hook salt");

        hook = new OKPadV2Hook{salt: salt}(address(pm), treasury, buybackVault, address(0));
        assertEq(address(hook), predicted);
        assertTrue(V4HookFlags.hasExactPermissions(address(hook), V4HookFlags.OKPAD_V2_REQUIRED_FLAGS));

        factory = new OKPadV2Factory(address(pm), address(hook), feeRouter, address(dividendFactory));
        hook.setFactory(address(factory));

        launchToken = new MockERC20V2("Launch Token", "LNCH", 1_000_000 ether);
        quoteToken = new MockERC20V2("Quote Token", "QUOT", 1_000_000 ether);
    }

    function _defaultParams() internal view returns (IOKPadV2Factory.LaunchV2Params memory p) {
        address[] memory exempt = new address[](1);
        exempt[0] = exemptWallet;

        p = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(launchToken),
            quoteToken: address(quoteToken),
            feeRecipient: creator,
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 200, // 2%
            sellTaxBps: 400, // 4%
            baseFeePips: 10_000, // 1%
            launchFeePips: 300_000, // 30%
            tickSpacing: 60,
            sqrtPriceX96: SQRT_PRICE_1_1,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Medium20s,
            modules: IOKPadV2Hook.HookModules({
                antiMev: false,
                autoBurn: false,
                deepenLp: false,
                autoBurnBps: 0,
                deepenLpBps: 0,
                antiMevMaxSwapBps: 0
            }),
            holderDividendsEnabled: false,
            editableProfile: true,
            metadataURI: "ipfs://okpad-v2-initial",
            exemptWallets: exempt
        });
    }

    function test_OnlyPoolManagerEnforcedOnHookCallbacks() public {
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        vm.prank(creator);
        (, PoolKey memory key,) = factory.registerAndInitializePool(p);

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
        ModifyLiquidityParams memory lp =
            ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: -100, salt: bytes32(0)});

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        hook.beforeInitialize(address(this), key, SQRT_PRICE_1_1);

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        hook.beforeSwap(trader, key, sp, "");

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        hook.afterSwap(trader, key, sp, V4DeltaLibrary.toBalanceDelta(-1 ether, 1 ether), "");

        vm.expectRevert(OKPadV2Hook.OnlyPoolManager.selector);
        hook.beforeRemoveLiquidity(creator, key, lp, "");
    }

    function test_PermanentLpLockAlwaysReverts() public {
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        vm.prank(creator);
        (, PoolKey memory key,) = factory.registerAndInitializePool(p);

        ModifyLiquidityParams memory lp =
            ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: -100, salt: bytes32(0)});

        vm.expectRevert(OKPadV2Hook.PermanentLpLock.selector);
        pm.callBeforeRemoveLiquidity(key, creator, lp, "");
    }

    function test_AntiSnipeModes_Off_Fast3s_Medium20s_Slow60s() public {
        // 1. Off
        {
            MockERC20V2 t = new MockERC20V2("T0", "T0", 1_000_000 ether);
            IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
            p.launchToken = address(t);
            p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Off;
            vm.prank(creator);
            (PoolId id,,) = factory.registerAndInitializePool(p);
            assertEq(hook.quoteEffectiveFeePips(id, trader, block.timestamp), 10_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, block.timestamp + 1), 10_000);
        }

        // 2. Fast3s: 100_000 -> 10_000 over 3s (delta = 90_000 => 30_000/s)
        {
            MockERC20V2 t = new MockERC20V2("T3", "T3", 1_000_000 ether);
            IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
            p.launchToken = address(t);
            p.baseFeePips = 10_000;
            p.launchFeePips = 100_000;
            p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Fast3s;
            vm.prank(creator);
            (PoolId id,,) = factory.registerAndInitializePool(p);
            uint256 t0 = block.timestamp;
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0), 100_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 1), 70_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 2), 40_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 3), 10_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 10), 10_000);
        }

        // 3. Medium20s: 210_000 -> 10_000 over 20s (delta = 200_000 => 10_000/s)
        {
            MockERC20V2 t = new MockERC20V2("T20", "T20", 1_000_000 ether);
            IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
            p.launchToken = address(t);
            p.baseFeePips = 10_000;
            p.launchFeePips = 210_000;
            p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Medium20s;
            vm.prank(creator);
            (PoolId id,,) = factory.registerAndInitializePool(p);
            uint256 t0 = block.timestamp;
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0), 210_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 10), 110_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 20), 10_000);
        }

        // 4. Slow60s: 310_000 -> 10_000 over 60s (delta = 300_000 => 5_000/s)
        {
            MockERC20V2 t = new MockERC20V2("T60", "T60", 1_000_000 ether);
            IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
            p.launchToken = address(t);
            p.baseFeePips = 10_000;
            p.launchFeePips = 310_000;
            p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Slow60s;
            vm.prank(creator);
            (PoolId id, PoolKey memory key,) = factory.registerAndInitializePool(p);
            uint256 t0 = block.timestamp;
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0), 310_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 30), 160_000);
            assertEq(hook.quoteEffectiveFeePips(id, trader, t0 + 60), 10_000);

            // Exempt wallet gets base fee immediately at t0 via beforeSwap override
            SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
            (bytes4 sel,, uint24 feeOverride) = pm.callBeforeSwap(key, exemptWallet, sp, "");
            assertEq(sel, IHooks.beforeSwap.selector);
            assertEq(feeOverride, uint24(10_000) | V4HookFlags.OVERRIDE_FEE_FLAG);

            // Non-exempt trader gets elevated launch fee at t0
            (,, uint24 traderOverride) = pm.callBeforeSwap(key, trader, sp, "");
            assertEq(traderOverride, uint24(310_000) | V4HookFlags.OVERRIDE_FEE_FLAG);
        }
    }

    function test_ExemptWalletCap_32Allowed_33Reverts() public {
        address[] memory wallets32 = new address[](32);
        for (uint256 i = 0; i < 32; i++) {
            wallets32[i] = address(uint160(0x1000 + i));
        }

        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        p.exemptWallets = wallets32;
        vm.prank(creator);
        (PoolId id,,) = factory.registerAndInitializePool(p);
        assertEq(hook.exemptWalletCount(id), 32);
        assertTrue(hook.isSnipeExempt(id, wallets32[0]));
        assertTrue(hook.isSnipeExempt(id, wallets32[31]));
        assertFalse(hook.isSnipeExempt(id, trader));

        // 33 wallets must revert TooManyExemptWallets
        address[] memory wallets33 = new address[](33);
        for (uint256 i = 0; i < 33; i++) {
            wallets33[i] = address(uint160(0x2000 + i));
        }
        MockERC20V2 t2 = new MockERC20V2("T2", "T2", 1_000_000 ether);
        p.launchToken = address(t2);
        p.exemptWallets = wallets33;

        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TooManyExemptWallets.selector);
        factory.registerAndInitializePool(p);
    }

    function test_SplitBuySellTax_CapEnforcedAndDirectionAccurate() public {
        // Exceeding buyTaxBps > 500 reverts
        IOKPadV2Factory.LaunchV2Params memory badBuy = _defaultParams();
        badBuy.buyTaxBps = 501;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TaxExceedsCap.selector);
        factory.registerAndInitializePool(badBuy);

        // Exceeding sellTaxBps > 500 reverts
        IOKPadV2Factory.LaunchV2Params memory badSell = _defaultParams();
        badSell.sellTaxBps = 501;
        vm.prank(creator);
        vm.expectRevert(OKPadV2Hook.TaxExceedsCap.selector);
        factory.registerAndInitializePool(badSell);

        // Valid split: 1% buy tax, 5% sell tax, Off anti-snipe, 1% base fee
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Off;
        p.buyTaxBps = 100; // 1%
        p.sellTaxBps = 500; // 5%
        p.baseFeePips = 10_000; // 1%
        vm.prank(creator);
        (PoolId id, PoolKey memory key,) = factory.registerAndInitializePool(p);

        assertEq(hook.quoteEffectiveTaxBps(id, true), 100);
        assertEq(hook.quoteEffectiveTaxBps(id, false), 500);

        bool launchIsToken0 = Currency.unwrap(key.currency0) == address(launchToken);

        // Buy swap of 100 quote tokens => 1% LP fee (1) + 1% buy tax (1) = 2
        SwapParams memory buySp = SwapParams({
            zeroForOne: !launchIsToken0,
            amountSpecified: -100 ether,
            sqrtPriceLimitX96: 0
        });
        BalanceDelta buyDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(500 ether, -100 ether)
            : V4DeltaLibrary.toBalanceDelta(-100 ether, 500 ether);
        pm.callAfterSwap(key, trader, buySp, buyDelta, "");
        // afterSwap emits telemetry without adding unbacked phantom fees to _poolAccounting
        assertEq(hook.getPoolAccounting(id).totalFeesAccrued, 0);

        // Sell swap of 100 quote notional => telemetry emitted, _poolAccounting remains 0 until real deposit
        SwapParams memory sellSp = SwapParams({
            zeroForOne: launchIsToken0,
            amountSpecified: -500 ether,
            sqrtPriceLimitX96: 0
        });
        BalanceDelta sellDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(-500 ether, 100 ether)
            : V4DeltaLibrary.toBalanceDelta(100 ether, -500 ether);
        pm.callAfterSwap(key, trader, sellSp, sellDelta, "");
        assertEq(hook.getPoolAccounting(id).totalFeesAccrued, 0);
    }

    function test_AntiMev_SameBlockThrottle_And_MaxSwapCap() public {
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        p.antiSnipeMode = IOKPadV2Hook.AntiSnipeMode.Medium20s;
        p.modules = IOKPadV2Hook.HookModules({
            antiMev: true,
            autoBurn: false,
            deepenLp: false,
            autoBurnBps: 0,
            deepenLpBps: 0,
            antiMevMaxSwapBps: 100 // 1% of 1_000_000 ether = 10_000 ether max single swap
        });

        vm.prank(creator);
        (, PoolKey memory key,) = factory.registerAndInitializePool(p);

        bool launchIsToken0 = Currency.unwrap(key.currency0) == address(launchToken);

        // Oversized launch-token leg (> 10_000 ether) reverts AntiMevMaxSwapExceeded in afterSwap
        SwapParams memory bigSp = SwapParams({zeroForOne: !launchIsToken0, amountSpecified: -50 ether, sqrtPriceLimitX96: 0});
        BalanceDelta bigDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(10_001 ether, -50 ether)
            : V4DeltaLibrary.toBalanceDelta(-50 ether, 10_001 ether);
        vm.expectRevert(OKPadV2Hook.AntiMevMaxSwapExceeded.selector);
        pm.callAfterSwap(key, trader, bigSp, bigDelta, "");

        // Normal swap succeeds
        SwapParams memory okSp = SwapParams({zeroForOne: !launchIsToken0, amountSpecified: -10 ether, sqrtPriceLimitX96: 0});
        BalanceDelta okDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(5_000 ether, -10 ether)
            : V4DeltaLibrary.toBalanceDelta(-10 ether, 5_000 ether);
        pm.callBeforeSwap(key, trader, okSp, "");
        pm.callAfterSwap(key, trader, okSp, okDelta, "");

        // Second swap in the SAME block by same trader reverts AntiMevSameBlockThrottle
        vm.expectRevert(OKPadV2Hook.AntiMevSameBlockThrottle.selector);
        pm.callBeforeSwap(key, trader, okSp, "");

        // Exempt wallet can swap multiple times in same block and above cap
        pm.callBeforeSwap(key, exemptWallet, bigSp, "");
        pm.callAfterSwap(key, exemptWallet, bigSp, bigDelta, "");
        pm.callBeforeSwap(key, exemptWallet, bigSp, "");
        pm.callAfterSwap(key, exemptWallet, bigSp, bigDelta, "");

        // Next block allows trader again
        vm.roll(block.number + 1);
        pm.callBeforeSwap(key, trader, okSp, "");
        pm.callAfterSwap(key, trader, okSp, okDelta, "");

        // After anti-MEV window (20s), big swap and same-block swaps are unrestricted
        vm.warp(block.timestamp + 25);
        pm.callBeforeSwap(key, trader, bigSp, "");
        pm.callAfterSwap(key, trader, bigSp, bigDelta, "");
        pm.callBeforeSwap(key, trader, bigSp, "");
        pm.callAfterSwap(key, trader, bigSp, bigDelta, "");
    }

    function test_AutoBurn_DeepenLp_PartnerFee_And_70_10_20_Claims() public {
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        p.partnerFeeRecipient = partner;
        p.partnerFeeBps = 400; // 4% of distributable (carved from 10% treasury => 6% treasury + 4% partner)
        p.modules = IOKPadV2Hook.HookModules({
            antiMev: false,
            autoBurn: true,
            deepenLp: true,
            autoBurnBps: 1_000, // 10% auto-burned to 0x...dEaD
            deepenLpBps: 1_000, // 10% earmarked to deepen LP
            antiMevMaxSwapBps: 0
        });

        vm.prank(creator);
        (PoolId id,,) = factory.registerAndInitializePool(p);

        // Deposit 1_000 tokens of fee
        // burn = 100, deepenLp = 100, distributable = 800
        // creator = 70% of 800 = 560
        // treasuryPool = 10% of 800 = 80 => partner = 4% of 800 = 32, treasury = 48
        // buyback = 20% of 800 = 160
        // Sum = 100 + 100 + 560 + 32 + 48 + 160 = 1000
        launchToken.approve(address(hook), 1_000 ether);
        hook.depositAndAccrueFee(id, address(launchToken), 1_000 ether);

        assertEq(launchToken.balanceOf(hook.DEAD_ADDRESS()), 100 ether);
        IOKPadV2Hook.PoolFeeAccounting memory acc = hook.getPoolAccounting(id);
        assertEq(acc.totalFeesAccrued, 1_000 ether);
        assertEq(acc.autoBurnAccrued, 100 ether);
        assertEq(acc.deepenLpAccrued, 100 ether);
        assertEq(acc.creatorFeesAccrued, 560 ether);
        assertEq(acc.partnerFeesAccrued, 32 ether);
        assertEq(acc.treasuryFeesAccrued, 48 ether);
        assertEq(acc.buybackFeesAccrued, 160 ether);

        vm.prank(creator);
        assertEq(hook.claimCreatorFees(id, address(launchToken)), 560 ether);
        assertEq(launchToken.balanceOf(creator), 560 ether);

        vm.prank(treasury);
        assertEq(hook.claimTreasuryFees(id, address(launchToken)), 48 ether);
        assertEq(launchToken.balanceOf(treasury), 48 ether);

        vm.prank(partner);
        assertEq(hook.claimPartnerFees(id, address(launchToken)), 32 ether);
        assertEq(launchToken.balanceOf(partner), 32 ether);

        vm.prank(buybackVault);
        assertEq(hook.claimBuybackFees(id, address(launchToken)), 160 ether);
        vm.prank(buybackVault);
        assertEq(hook.claimDeepenLpFees(id, address(launchToken)), 100 ether);
        assertEq(launchToken.balanceOf(buybackVault), 260 ether);
    }

    function test_BinaryHolderDividends_Routes100PercentOfCreatorShare() public {
        IOKPadV2Factory.LaunchV2Params memory p = _defaultParams();
        p.holderDividendsEnabled = true;
        p.feeRecipient = creator; // Ignored when binary holderDividendsEnabled == true

        address expectedPool = dividendFactory.predictPool(address(launchToken));

        vm.prank(creator);
        (PoolId id,,) = factory.registerAndInitializePool(p);

        IOKPadV2Hook.PoolConfig memory cfg = hook.getPoolConfig(id);
        assertTrue(cfg.holderDividendsEnabled);
        assertEq(cfg.feeRecipient, expectedPool);
        assertEq(factory.getLaunchRecord(id).feeRecipient, expectedPool);

        // Deposit 100 quote tokens -> 70 goes to HolderDividendPool when claimed
        quoteToken.approve(address(hook), 100 ether);
        hook.depositAndAccrueFee(id, address(quoteToken), 100 ether);

        vm.prank(creator);
        uint256 claimed = hook.claimCreatorFees(id, address(quoteToken));
        assertEq(claimed, 70 ether);
        assertEq(quoteToken.balanceOf(expectedPool), 70 ether);
        assertEq(quoteToken.balanceOf(creator), 0);
    }

    function test_EditableProfile_MutableVsImmutable() public {
        // 1. Editable = true
        IOKPadV2Factory.LaunchV2Params memory p1 = _defaultParams();
        p1.editableProfile = true;
        vm.prank(creator);
        (PoolId id1,,) = factory.registerAndInitializePool(p1);

        // Non-creator cannot update
        vm.prank(trader);
        vm.expectRevert(OKPadV2Factory.Unauthorized.selector);
        factory.updateMetadataURI(id1, "ipfs://hijack");

        // Creator can update
        vm.prank(creator);
        factory.updateMetadataURI(id1, "ipfs://okpad-v2-updated");
        assertEq(factory.getLaunchRecord(id1).metadataURI, "ipfs://okpad-v2-updated");

        // 2. Editable = false (immutable forever)
        MockERC20V2 t2 = new MockERC20V2("Imm", "IMM", 1_000_000 ether);
        IOKPadV2Factory.LaunchV2Params memory p2 = _defaultParams();
        p2.launchToken = address(t2);
        p2.editableProfile = false;
        vm.prank(creator);
        (PoolId id2,,) = factory.registerAndInitializePool(p2);

        vm.prank(creator);
        vm.expectRevert(OKPadV2Factory.ProfileImmutable.selector);
        factory.updateMetadataURI(id2, "ipfs://cannot-change");
    }

    function test_FactoryFindHookSaltHelper() public view {
        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(address(pm), treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(initCode);

        (bytes32 salt, address mined) = factory.findHookSalt(address(this), initCodeHash, 200_000);
        assertTrue(factory.hasValidHookPermissions(mined));
        assertEq(factory.predictHookAddress(address(this), salt, initCodeHash), mined);
    }
}
