// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {MockV3Factory, MockWOKB, MockQuoteERC20} from "./helpers/OKPadMocks.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    SwapParams,
    BalanceDelta,
    BeforeSwapDelta,
    IHooks,
    V4HookFlags,
    V4PoolIdLibrary,
    V4DeltaLibrary
} from "../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../src/v2/OKPadV2Factory.sol";

// -----------------------------------------------------------------------------
// Local benchmark fixtures (offline mocks only; no mainnet dependency).
// -----------------------------------------------------------------------------

contract GasBenchLaunchFactory {
    address public immutable wokb;
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function registerToken(address token, address feeRecipient, address quote) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = feeRecipient;
        quoteOf[token] = quote;
    }
}

contract GasBenchLaunchToken is ERC20 {
    address public dividendPool;

    constructor() ERC20("OKPad Gas Benchmark Token", "OKGAS") {
        _mint(msg.sender, 1_000_000_000 ether);
    }

    function setDividendPool(address pool_) external {
        dividendPool = pool_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (dividendPool != address(0)) {
            IHolderDividendPool(dividendPool).onTokenTransfer(from, to, value);
        }
    }
}

contract GasBenchMockV4PoolManager {
    using V4PoolIdLibrary for PoolKey;

    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24) {
        bytes4 sel = key.hooks.beforeInitialize(msg.sender, key, sqrtPriceX96);
        require(sel == IHooks.beforeInitialize.selector, "bad beforeInitialize selector");
        return 0;
    }
}

contract GasBenchMockDividendFactoryV2 {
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

/// @dev Stands in for the Uniswap V4 PoolManager calling hook callbacks as INTERNAL calls of a swap.
///      Hook callbacks are never top-level transactions, so they are measured from inside this wrapper
///      with `vm.lastFrameGas()` (nested frame: excludes the 21,000 intrinsic transaction gas).
contract GasBenchHookCaller {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function beforeSwap(OKPadV2Hook hook, address pm, address sender, PoolKey calldata key, SwapParams calldata params)
        external
        returns (uint256 gasUsed, int256 refund, uint24 fee)
    {
        vm.prank(pm);
        (,, fee) = hook.beforeSwap(sender, key, params, "");
        Vm.Gas memory g = vm.lastFrameGas();
        gasUsed = g.gasTotalUsed;
        refund = g.gasRefunded;
    }

    function afterSwap(
        OKPadV2Hook hook,
        address pm,
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta
    ) external returns (uint256 gasUsed, int256 refund) {
        vm.prank(pm);
        hook.afterSwap(sender, key, params, delta, "");
        Vm.Gas memory g = vm.lastFrameGas();
        gasUsed = g.gasTotalUsed;
        refund = g.gasRefunded;
    }
}

/// @title GasBenchmarks
/// @notice Deterministic gas benchmarks for core OKPad protocol actions.
/// @dev Top-level user transactions are measured with Foundry isolation (default), where
///      `vm.lastFrameGas().gasTotalUsed` includes the 21,000 intrinsic gas and calldata cost, i.e. the
///      gas a real transaction pays before refunds. `gasRefunded` is recorded separately.
///      Results are emitted to `contracts/snapshots/GasBenchmarks.json` by `forge snapshot`/`forge test`.
///      Reproduce: cd contracts && forge snapshot --match-path test/GasBenchmarks.t.sol --snap .gas-snapshot
contract GasBenchmarks is Test {
    string internal constant GROUP = "GasBenchmarks";

    address internal owner = address(this);
    address internal treasury = address(0xFEE1);
    address internal locker = address(0x10C4);
    address internal creator = address(0xC0FFEE);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    GasBenchLaunchFactory internal launchFactory;
    FeeRouter internal feeRouter;
    HolderDividendFactory internal dividendFactory;

    GasBenchLaunchToken internal launchToken; // feeRecipient = creator
    GasBenchLaunchToken internal divToken; // feeRecipient = dividend pool
    MockQuoteERC20 internal quoteToken; // 6 decimals
    HolderDividendPool internal pool;

    uint256 internal constant NATIVE_FEE = 1 ether;
    uint256 internal constant QUOTE_FEE = 1_000e6;
    uint256 internal constant STAKE_AMOUNT = 100_000 ether;

    function setUp() public {
        vm.warp(1_700_000_000);
        vm.roll(1_000_000);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        launchFactory = new GasBenchLaunchFactory(address(wokb));
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(0x5A02), address(v3Factory));
        feeRouter.setWiring(address(launchFactory), locker);
        dividendFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(launchFactory),
            locker,
            address(0x5A02),
            address(0x9051),
            address(v3Factory),
            address(wokb)
        );
        dividendFactory.setTaxRouter(address(0x7A10));

        launchToken = new GasBenchLaunchToken();
        divToken = new GasBenchLaunchToken();
        quoteToken = new MockQuoteERC20("USD Coin", "USDC", 6);

        launchFactory.registerToken(address(launchToken), creator, address(quoteToken));
        address predicted = dividendFactory.predictPool(address(divToken));
        launchFactory.registerToken(address(divToken), predicted, address(wokb));
        vm.prank(address(launchFactory));
        pool = HolderDividendPool(
            payable(dividendFactory.deployPoolForLaunch(address(divToken), address(this), address(wokb)))
        );
        divToken.setDividendPool(address(pool));

        vm.deal(locker, 1_000 ether);
        quoteToken.mint(locker, 1_000_000e6);
        vm.prank(locker);
        quoteToken.approve(address(feeRouter), type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Recording helpers
    // -------------------------------------------------------------------------

    /// @dev Record the last TOP-LEVEL call (isolated transaction gas, before refunds) plus its refund.
    function _recordTopLevel(string memory name) internal returns (uint256 used) {
        Vm.Gas memory g = vm.lastFrameGas();
        used = g.gasTotalUsed;
        vm.snapshotValue(GROUP, name, used);
        vm.snapshotValue(GROUP, string.concat(name, ".refund"), uint256(uint64(g.gasRefunded)));
        emit log_named_uint(string.concat(name, " gasUsed"), used);
        emit log_named_int(string.concat(name, " refund"), g.gasRefunded);
    }

    function _recordValue(string memory name, uint256 value) internal {
        vm.snapshotValue(GROUP, name, value);
        emit log_named_uint(name, value);
    }

    function _routeNative(address token, address recipient, uint256 amount) internal {
        vm.prank(locker);
        feeRouter.routeFee{value: amount}(token, recipient);
    }

    function _routeQuote(address token, address recipient, uint256 amount) internal {
        vm.prank(locker);
        feeRouter.routeFeeToken(token, recipient, address(quoteToken), amount);
    }

    // -------------------------------------------------------------------------
    // FeeRouter
    // -------------------------------------------------------------------------

    /// @dev "accrueNative" in the benchmark brief == FeeRouter.routeFee (native OKB fee accrual).
    function test_gas_FeeRouter_accrueNative_routeFee_first() public {
        _routeNative(address(launchToken), creator, NATIVE_FEE);
        _recordTopLevel("FeeRouter.routeFee.native.firstAccrual");
        assertEq(feeRouter.creatorFees(creator), 0.7 ether);
    }

    function test_gas_FeeRouter_accrueNative_routeFee_subsequent() public {
        _routeNative(address(launchToken), creator, NATIVE_FEE);
        _routeNative(address(launchToken), creator, NATIVE_FEE);
        _recordTopLevel("FeeRouter.routeFee.native.subsequentAccrual");
        assertEq(feeRouter.creatorFees(creator), 1.4 ether);
    }

    /// @dev "accrueQuote" in the benchmark brief == FeeRouter.routeFeeToken (ERC-20 quote fee accrual).
    function test_gas_FeeRouter_accrueQuote_routeFeeToken_first() public {
        _routeQuote(address(launchToken), creator, QUOTE_FEE);
        _recordTopLevel("FeeRouter.routeFeeToken.quote.firstAccrual");
        assertEq(feeRouter.creatorFeesQuote(creator, address(quoteToken)), 700e6);
    }

    function test_gas_FeeRouter_accrueQuote_routeFeeToken_subsequent() public {
        _routeQuote(address(launchToken), creator, QUOTE_FEE);
        _routeQuote(address(launchToken), creator, QUOTE_FEE);
        _recordTopLevel("FeeRouter.routeFeeToken.quote.subsequentAccrual");
        assertEq(feeRouter.creatorFeesQuote(creator, address(quoteToken)), 1_400e6);
    }

    function test_gas_FeeRouter_claimCreatorFees_native() public {
        _routeNative(address(launchToken), creator, NATIVE_FEE);
        vm.prank(creator);
        feeRouter.claimCreatorFees();
        _recordTopLevel("FeeRouter.claimCreatorFees.native");
        assertEq(creator.balance, 0.7 ether);
    }

    function test_gas_FeeRouter_claimCreatorFeesQuote() public {
        _routeQuote(address(launchToken), creator, QUOTE_FEE);
        vm.prank(creator);
        feeRouter.claimCreatorFeesQuote(address(quoteToken));
        _recordTopLevel("FeeRouter.claimCreatorFeesQuote.quote");
        assertEq(quoteToken.balanceOf(creator), 700e6);
    }

    function test_gas_FeeRouter_claimTreasuryFees_native() public {
        _routeNative(address(launchToken), creator, NATIVE_FEE);
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        _recordTopLevel("FeeRouter.claimTreasuryFees.native");
        assertEq(treasury.balance, 0.1 ether);
    }

    function test_gas_FeeRouter_claimTreasuryFeesQuote() public {
        _routeQuote(address(launchToken), creator, QUOTE_FEE);
        vm.prank(treasury);
        feeRouter.claimTreasuryFeesQuote(address(quoteToken));
        _recordTopLevel("FeeRouter.claimTreasuryFeesQuote.quote");
        assertEq(quoteToken.balanceOf(treasury), 100e6);
    }

    // -------------------------------------------------------------------------
    // Holder dividends
    // -------------------------------------------------------------------------

    function test_gas_HolderDividendFactory_deployPool() public {
        GasBenchLaunchToken fresh = new GasBenchLaunchToken();
        vm.prank(address(launchFactory));
        dividendFactory.deployPoolForLaunch(address(fresh), address(0x9001), address(wokb));
        _recordTopLevel("HolderDividendFactory.deployPool");
        assertTrue(dividendFactory.poolOf(address(fresh)) != address(0));
    }

    function test_gas_HolderDividendPool_transferHook_firstHolder() public {
        divToken.transfer(alice, STAKE_AMOUNT);
        _recordTopLevel("HolderDividendPool.transferHook.firstHolder");
        assertEq(pool.eligibleBalance(alice), STAKE_AMOUNT);
    }

    function test_gas_HolderDividendPool_transferHook_secondHolder() public {
        divToken.transfer(alice, STAKE_AMOUNT);
        divToken.transfer(bob, STAKE_AMOUNT);
        _recordTopLevel("HolderDividendPool.transferHook.secondHolder");
        assertEq(pool.totalEligibleSupply(), 2 * STAKE_AMOUNT);
    }

    function test_gas_HolderDividendPool_syncRewards_native() public {
        divToken.transfer(alice, STAKE_AMOUNT);
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(address(divToken), address(pool), NATIVE_FEE);
        pool.syncRewards();
        _recordTopLevel("HolderDividendPool.syncRewards.native");
        assertApproxEqAbs(pool.pendingRewards(alice), 0.7 ether, 1);
    }

    function test_gas_HolderDividendPool_claim_native() public {
        divToken.transfer(alice, STAKE_AMOUNT);
        vm.warp(block.timestamp + pool.MIN_ROUND_DURATION());
        _routeNative(address(divToken), address(pool), NATIVE_FEE);
        pool.syncRewards();
        vm.prank(alice);
        pool.claim();
        _recordTopLevel("HolderDividendPool.claim.native");
        assertApproxEqAbs(alice.balance, 0.7 ether, 1);
    }
}

/// @title GasBenchmarksV2Hook
/// @notice Gas benchmarks for OKPad V2 hook pool registration and swap hook overhead.
contract GasBenchmarksV2Hook is Test {
    using V4PoolIdLibrary for PoolKey;

    string internal constant GROUP = "GasBenchmarks";

    GasBenchMockV4PoolManager internal pm;
    GasBenchMockDividendFactoryV2 internal dividendFactory;
    GasBenchHookCaller internal caller;
    OKPadV2Hook internal hook;
    OKPadV2Factory internal factory;

    MockQuoteERC20 internal launchToken;
    MockQuoteERC20 internal quoteToken;

    address internal treasury = address(0x7EA5001);
    address internal buybackVault = address(0xB07BAC4);
    address internal feeRouter = address(0xFEE2001);
    address internal creator = address(0xC2EA702);
    address internal trader = address(0x72AD32);
    address internal exemptWallet = address(0xE1E0971);

    uint160 internal constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    PoolKey internal key;
    bool internal launchIsCurrency0;

    function setUp() public {
        vm.warp(1_700_000_000);
        vm.roll(1_000_000);
        pm = new GasBenchMockV4PoolManager();
        dividendFactory = new GasBenchMockDividendFactoryV2();
        caller = new GasBenchHookCaller();

        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode, abi.encode(address(pm), treasury, buybackVault, address(0))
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

        launchToken = new MockQuoteERC20("Launch Token", "LNCH", 18);
        quoteToken = new MockQuoteERC20("Quote Token", "QUOT", 18);
        launchIsCurrency0 = address(launchToken) < address(quoteToken);
    }

    function _params(IOKPadV2Hook.AntiSnipeMode mode) internal view returns (IOKPadV2Factory.LaunchV2Params memory p) {
        address[] memory exempt = new address[](1);
        exempt[0] = exemptWallet;
        p = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(launchToken),
            quoteToken: address(quoteToken),
            feeRecipient: creator,
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 200,
            sellTaxBps: 400,
            baseFeePips: 10_000,
            launchFeePips: 300_000,
            tickSpacing: 60,
            sqrtPriceX96: SQRT_PRICE_1_1,
            antiSnipeMode: mode,
            modules: IOKPadV2Hook.HookModules({
                antiMev: false, autoBurn: false, deepenLp: false, autoBurnBps: 0, deepenLpBps: 0, antiMevMaxSwapBps: 0
            }),
            holderDividendsEnabled: false,
            editableProfile: true,
            metadataURI: "ipfs://okpad-v2-initial",
            exemptWallets: exempt
        });
    }

    function _launch(IOKPadV2Hook.AntiSnipeMode mode) internal {
        vm.prank(creator);
        (, key,) = factory.registerAndInitializePool(_params(mode));
    }

    function _recordTopLevel(string memory name) internal {
        Vm.Gas memory g = vm.lastFrameGas();
        vm.snapshotValue(GROUP, name, g.gasTotalUsed);
        vm.snapshotValue(GROUP, string.concat(name, ".refund"), uint256(uint64(g.gasRefunded)));
        emit log_named_uint(string.concat(name, " gasUsed"), g.gasTotalUsed);
    }

    /// @dev Buy: quote in, launch token out. Exact-in 1 quote.
    function _buyParams() internal view returns (SwapParams memory) {
        return SwapParams({zeroForOne: !launchIsCurrency0, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
    }

    function _sellParams() internal view returns (SwapParams memory) {
        return SwapParams({zeroForOne: launchIsCurrency0, amountSpecified: -1 ether, sqrtPriceLimitX96: 0});
    }

    /// @dev PoolManager delta for a buy: quote currency decreases for the swapper (negative), launch positive.
    function _buyDelta() internal view returns (BalanceDelta) {
        return launchIsCurrency0
            ? V4DeltaLibrary.toBalanceDelta(int128(1 ether), int128(-1 ether))
            : V4DeltaLibrary.toBalanceDelta(int128(-1 ether), int128(1 ether));
    }

    function _sellDelta() internal view returns (BalanceDelta) {
        return launchIsCurrency0
            ? V4DeltaLibrary.toBalanceDelta(int128(-1 ether), int128(1 ether))
            : V4DeltaLibrary.toBalanceDelta(int128(1 ether), int128(-1 ether));
    }

    function test_gas_OKPadV2Factory_registerAndInitializePool() public {
        vm.prank(creator);
        factory.registerAndInitializePool(_params(IOKPadV2Hook.AntiSnipeMode.Off));
        _recordTopLevel("OKPadV2Factory.registerAndInitializePool");
        assertEq(factory.launchCount(), 1);
    }

    function test_gas_OKPadV2Factory_registerAndInitializePool_antiSnipeMedium20s() public {
        vm.prank(creator);
        factory.registerAndInitializePool(_params(IOKPadV2Hook.AntiSnipeMode.Medium20s));
        _recordTopLevel("OKPadV2Factory.registerAndInitializePool.antiSnipeMedium20s");
        assertEq(factory.launchCount(), 1);
    }

    function test_gas_OKPadV2Hook_swapOverhead_afterDecay_buy() public {
        _launch(IOKPadV2Hook.AntiSnipeMode.Medium20s);
        vm.warp(block.timestamp + 1 hours); // after anti-snipe decay: steady-state base fee
        (uint256 beforeGas, int256 beforeRefund,) = caller.beforeSwap(hook, address(pm), trader, key, _buyParams());
        (uint256 afterGas, int256 afterRefund) =
            caller.afterSwap(hook, address(pm), trader, key, _buyParams(), _buyDelta());
        vm.snapshotValue(GROUP, "OKPadV2Hook.beforeSwap.buy.afterDecay", beforeGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.afterSwap.buy.afterDecay", afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.buy.afterDecay", beforeGas + afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.buy.afterDecay.refund", uint256(beforeRefund + afterRefund));
        emit log_named_uint("beforeSwap", beforeGas);
        emit log_named_uint("afterSwap", afterGas);
        assertGt(beforeGas, 0);
        assertGt(afterGas, 0);
        assertGe(beforeRefund, 0);
        assertGe(afterRefund, 0);
    }

    function test_gas_OKPadV2Hook_swapOverhead_afterDecay_buy_subsequentSwap() public {
        _launch(IOKPadV2Hook.AntiSnipeMode.Medium20s);
        vm.warp(block.timestamp + 1 hours);
        // First swap initializes the pool's fee-accounting slots; the second swap is steady state.
        caller.beforeSwap(hook, address(pm), trader, key, _buyParams());
        caller.afterSwap(hook, address(pm), trader, key, _buyParams(), _buyDelta());
        vm.roll(block.number + 1);
        (uint256 beforeGas, int256 beforeRefund,) = caller.beforeSwap(hook, address(pm), trader, key, _buyParams());
        (uint256 afterGas, int256 afterRefund) =
            caller.afterSwap(hook, address(pm), trader, key, _buyParams(), _buyDelta());
        vm.snapshotValue(GROUP, "OKPadV2Hook.beforeSwap.buy.afterDecay.subsequentSwap", beforeGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.afterSwap.buy.afterDecay.subsequentSwap", afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.buy.afterDecay.subsequentSwap", beforeGas + afterGas);
        vm.snapshotValue(
            GROUP, "OKPadV2Hook.swapOverhead.buy.afterDecay.subsequentSwap.refund", uint256(beforeRefund + afterRefund)
        );
        emit log_named_uint("beforeSwap", beforeGas);
        emit log_named_uint("afterSwap", afterGas);
        assertGt(beforeGas, 0);
        assertGt(afterGas, 0);
        assertGe(beforeRefund, 0);
        assertGe(afterRefund, 0);
    }

    function test_gas_OKPadV2Hook_swapOverhead_duringAntiSnipe_buy() public {
        _launch(IOKPadV2Hook.AntiSnipeMode.Medium20s);
        vm.warp(block.timestamp + 5); // inside the 20s anti-snipe window
        (uint256 beforeGas, int256 beforeRefund,) = caller.beforeSwap(hook, address(pm), trader, key, _buyParams());
        (uint256 afterGas, int256 afterRefund) =
            caller.afterSwap(hook, address(pm), trader, key, _buyParams(), _buyDelta());
        vm.snapshotValue(GROUP, "OKPadV2Hook.beforeSwap.buy.duringAntiSnipe", beforeGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.afterSwap.buy.duringAntiSnipe", afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.buy.duringAntiSnipe", beforeGas + afterGas);
        vm.snapshotValue(
            GROUP, "OKPadV2Hook.swapOverhead.buy.duringAntiSnipe.refund", uint256(beforeRefund + afterRefund)
        );
        emit log_named_uint("beforeSwap", beforeGas);
        emit log_named_uint("afterSwap", afterGas);
        assertGt(beforeGas, 0);
        assertGt(afterGas, 0);
        assertGe(beforeRefund, 0);
        assertGe(afterRefund, 0);
    }

    function test_gas_OKPadV2Hook_swapOverhead_afterDecay_sell() public {
        _launch(IOKPadV2Hook.AntiSnipeMode.Medium20s);
        vm.warp(block.timestamp + 1 hours);
        (uint256 beforeGas, int256 beforeRefund,) = caller.beforeSwap(hook, address(pm), trader, key, _sellParams());
        (uint256 afterGas, int256 afterRefund) =
            caller.afterSwap(hook, address(pm), trader, key, _sellParams(), _sellDelta());
        vm.snapshotValue(GROUP, "OKPadV2Hook.beforeSwap.sell.afterDecay", beforeGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.afterSwap.sell.afterDecay", afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.sell.afterDecay", beforeGas + afterGas);
        vm.snapshotValue(GROUP, "OKPadV2Hook.swapOverhead.sell.afterDecay.refund", uint256(beforeRefund + afterRefund));
        emit log_named_uint("beforeSwap", beforeGas);
        emit log_named_uint("afterSwap", afterGas);
        assertGt(beforeGas, 0);
        assertGt(afterGas, 0);
        assertGe(beforeRefund, 0);
        assertGe(afterRefund, 0);
    }
}
