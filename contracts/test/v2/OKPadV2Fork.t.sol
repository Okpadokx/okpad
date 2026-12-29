// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {
    PoolId,
    PoolKey,
    IPoolManager,
    V4HookFlags
} from "../../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../../src/v2/OKPadV2Factory.sol";
import {IHolderDividendFactory} from "../../src/v2/interfaces/IHolderDividendFactory.sol";
import {MockERC20V2} from "./OKPadV2Hook.t.sol";

/// @notice Live fork test against X Layer Mainnet (196) Uniswap V4 PoolManager & OKPad V1 contracts.
contract OKPadV2ForkTest is Test {
    // Verified live X Layer Mainnet (196) Uniswap V4 contracts
    address internal constant LIVE_V4_POOL_MANAGER = 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32;
    address internal constant LIVE_V4_POSITION_MANAGER = 0xcF1EAFC6928dC385A342E7C6491d371d2871458b;
    address internal constant LIVE_V4_QUOTER = 0x8928074CA1b241D8Ec02815881c1Af11E8bC5219;
    address internal constant LIVE_V4_STATE_VIEW = 0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990;
    address internal constant LIVE_V4_UNIVERSAL_ROUTER = 0xDa00aE15d3A71466517129255255db7c0c0956d3;

    // Verified live X Layer Mainnet (196) OKPad V1 contracts
    address internal constant LIVE_FEE_ROUTER = 0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1;
    address internal constant LIVE_HOLDER_DIVIDEND_FACTORY = 0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74;
    address internal constant LIVE_WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;

    uint160 internal constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);
    }

    function test_Fork_LiveXLayer196_V4BytecodeAndRealPoolInitialize() public {
        // 1. Verify live bytecode on all canonical X Layer 196 Uniswap V4 + OKPad contracts
        assertGt(LIVE_V4_POOL_MANAGER.code.length, 0, "PoolManager missing bytecode");
        assertGt(LIVE_V4_POSITION_MANAGER.code.length, 0, "PositionManager missing bytecode");
        assertGt(LIVE_V4_QUOTER.code.length, 0, "V4Quoter missing bytecode");
        assertGt(LIVE_V4_STATE_VIEW.code.length, 0, "StateView missing bytecode");
        assertGt(LIVE_V4_UNIVERSAL_ROUTER.code.length, 0, "UniversalRouter missing bytecode");
        assertGt(LIVE_FEE_ROUTER.code.length, 0, "FeeRouter missing bytecode");
        assertGt(LIVE_HOLDER_DIVIDEND_FACTORY.code.length, 0, "HolderDividendFactory missing bytecode");

        IPoolManager pm = IPoolManager(LIVE_V4_POOL_MANAGER);
        assertTrue(pm.owner() != address(0), "PoolManager owner zero");
        console2.log("Live V4 PoolManager owner:", pm.owner());
        console2.log("Live V4 PoolManager protocolFeeController:", pm.protocolFeeController());

        // 2. Mine a real CREATE2 salt satisfying Uniswap V4 hook permission bits (0x22C0)
        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(LIVE_V4_POOL_MANAGER, LIVE_FEE_ROUTER, LIVE_FEE_ROUTER, address(0))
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
        assertTrue(found, "Failed to mine V4 hook salt on fork");

        // 3. Deploy OKPadV2Hook + OKPadV2Factory wired to LIVE PoolManager & LIVE HolderDividendFactory
        OKPadV2Hook hook = new OKPadV2Hook{salt: salt}(LIVE_V4_POOL_MANAGER, LIVE_FEE_ROUTER, LIVE_FEE_ROUTER, address(0));
        assertEq(address(hook), predicted);

        OKPadV2Factory factory =
            new OKPadV2Factory(LIVE_V4_POOL_MANAGER, address(hook), LIVE_FEE_ROUTER, LIVE_HOLDER_DIVIDEND_FACTORY);
        hook.setFactory(address(factory));

        // 4. Register & initialize a real Uniswap V4 pool on the LIVE X Layer 196 PoolManager!
        MockERC20V2 token = new MockERC20V2("OKPad V2 Fork Test", "V2FK", 1_000_000 ether);
        address[] memory exempt = new address[](1);
        exempt[0] = address(0xE1E0971);

        IOKPadV2Factory.LaunchV2Params memory params = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(token),
            quoteToken: LIVE_WOKB,
            feeRecipient: address(this),
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 200,
            sellTaxBps: 300,
            baseFeePips: 10_000,
            launchFeePips: 250_000,
            tickSpacing: 60,
            sqrtPriceX96: SQRT_PRICE_1_1,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Medium20s,
            modules: IOKPadV2Hook.HookModules({
                antiMev: true,
                autoBurn: true,
                deepenLp: true,
                autoBurnBps: 1_000,
                deepenLpBps: 1_000,
                antiMevMaxSwapBps: 200
            }),
            holderDividendsEnabled: true,
            editableProfile: false,
            metadataURI: "ipfs://okpad-v2-live-fork",
            exemptWallets: exempt
        });

        (PoolId poolId, PoolKey memory key, int24 tick) = factory.registerAndInitializePool(params);
        assertEq(tick, 0);
        assertEq(address(key.hooks), address(hook));

        // Verify LIVE PoolManager called beforeInitialize on our hook!
        IOKPadV2Hook.PoolConfig memory cfg = hook.getPoolConfig(poolId);
        assertTrue(cfg.initialized, "Live PoolManager did not invoke beforeInitialize");
        assertEq(cfg.launchTimestamp, uint64(block.timestamp));
        assertTrue(cfg.holderDividendsEnabled);
        assertEq(cfg.feeRecipient, IHolderDividendFactory(LIVE_HOLDER_DIVIDEND_FACTORY).predictPool(address(token)));
        assertEq(hook.quoteEffectiveFeePips(poolId, address(0x1234), block.timestamp), 250_000);
        assertEq(hook.quoteEffectiveFeePips(poolId, address(0x1234), block.timestamp + 20), 10_000);
        assertEq(hook.quoteEffectiveFeePips(poolId, exempt[0], block.timestamp), 10_000);

        console2.log("Initialized LIVE Uniswap V4 pool on X Layer 196 via OKPadV2Hook:", address(hook));
    }

    function test_Fork_LiveXLayer196_AntiSniperOpeningFeeDecay_And_HolderDividends() public {
        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(LIVE_V4_POOL_MANAGER, LIVE_FEE_ROUTER, LIVE_FEE_ROUTER, address(0))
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
        assertTrue(found, "Failed to mine V4 hook salt on fork");

        OKPadV2Hook hook = new OKPadV2Hook{salt: salt}(LIVE_V4_POOL_MANAGER, LIVE_FEE_ROUTER, LIVE_FEE_ROUTER, address(0));
        OKPadV2Factory factory =
            new OKPadV2Factory(LIVE_V4_POOL_MANAGER, address(hook), LIVE_FEE_ROUTER, LIVE_HOLDER_DIVIDEND_FACTORY);
        hook.setFactory(address(factory));

        MockERC20V2 token = new MockERC20V2("OKPad AntiSniper Fork", "ASFK", 1_000_000 ether);
        address[] memory exempt = new address[](0);

        IOKPadV2Factory.LaunchV2Params memory params = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(token),
            quoteToken: LIVE_WOKB,
            feeRecipient: address(this),
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 0,
            sellTaxBps: 0,
            baseFeePips: 10_000,
            launchFeePips: 0,
            tickSpacing: 60,
            sqrtPriceX96: SQRT_PRICE_1_1,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Off,
            modules: IOKPadV2Hook.HookModules({
                antiMev: true,
                autoBurn: false,
                deepenLp: false,
                autoBurnBps: 0,
                deepenLpBps: 0,
                antiMevMaxSwapBps: 200
            }),
            holderDividendsEnabled: true,
            editableProfile: false,
            metadataURI: "ipfs://okpad-v2-antisniper-fork",
            exemptWallets: exempt
        });

        IOKPadV2Hook.AntiSniperParams memory asParams =
            IOKPadV2Hook.AntiSniperParams({enabled: true, openingFeeBps: 9_500, decayDurationSeconds: 60});

        uint64 t0 = uint64(block.timestamp);
        (PoolId poolId,, int24 tick) = factory.registerAndInitializePoolWithAntiSniper(params, asParams);
        assertEq(tick, 0);

        IOKPadV2Hook.AntiSniperConfig memory asc = hook.getAntiSniperConfig(poolId);
        assertTrue(asc.enabled);
        assertEq(asc.openingFeeBps, 9_500);
        assertEq(asc.baseFeeBps, 100);
        assertEq(asc.decayDurationSeconds, 60);
        assertEq(asc.launchTimestamp, t0);
        assertEq(asc.decayEndTimestamp, t0 + 60);

        // Verify live decay checkpoints on X Layer 196 fork
        assertEq(hook.currentSwapFeeBps(poolId), 9_500);
        assertEq(hook.quoteAntiSniperFeeBps(poolId, t0 + 30), 4_800);
        assertEq(hook.quoteAntiSniperFeeBps(poolId, t0 + 60), 100);
        assertEq(hook.quoteAntiSniperFeeBps(poolId, t0 + 600), 100);
        assertEq(hook.getPoolConfig(poolId).feeRecipient, IHolderDividendFactory(LIVE_HOLDER_DIVIDEND_FACTORY).predictPool(address(token)));
    }
}
