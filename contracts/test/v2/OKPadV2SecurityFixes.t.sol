// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {OKPadV2Hook} from "../../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../../src/v2/OKPadV2Factory.sol";
import {IOKPadV2Hook} from "../../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../../src/v2/interfaces/IOKPadV2Factory.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    SwapParams,
    BalanceDelta,
    V4HookFlags,
    V4DeltaLibrary
} from "../../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {MockERC20V2, MockV4PoolManager, MockHolderDividendFactoryV2} from "./OKPadV2Hook.t.sol";

/// @dev Minimal 6-decimal ERC-20 mock (like USDC) to prove anti-MEV cap handles non-18-dec quotes accurately.
contract MockERC20SixDec {
    string public name = "USD Coin";
    string public symbol = "USDC";
    uint8 public decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(uint256 initialSupply) {
        totalSupply = initialSupply;
        balanceOf[msg.sender] = initialSupply;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (allowance[from][msg.sender] != type(uint256).max) {
            allowance[from][msg.sender] -= amount;
        }
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// @dev Simulates a V1 HolderDividendPool whose launchFactory does not recognize a V2-native token.
contract MockV1FeeRouter {
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;
}

contract MockV1LaunchFactory {
    address public wokb;
    mapping(address => address) public quoteOf;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function setQuote(address token, address quote) external {
        quoteOf[token] = quote;
    }
}

contract MockV1HolderDividendPool {
    address public immutable feeRouter;
    address public immutable launchFactory;
    mapping(address => bool) public isTrackedAsset;

    constructor(address feeRouter_, address launchFactory_) {
        feeRouter = feeRouter_;
        launchFactory = launchFactory_;
    }

    function setTracked(address asset, bool tracked) external {
        isTrackedAsset[asset] = tracked;
    }
}

contract MockV1DividendFactoryForV2 {
    address public immutable pool;

    constructor(address pool_) {
        pool = pool_;
    }

    function ensurePool(address) external view returns (address) {
        return pool;
    }

    function predictPool(address) external view returns (address) {
        return pool;
    }
}

contract OKPadV2SecurityFixesTest is Test {
    MockV4PoolManager internal pm;
    MockHolderDividendFactoryV2 internal divFactory;
    OKPadV2Hook internal hook;
    OKPadV2Factory internal factory;
    MockERC20V2 internal launchToken;
    MockERC20SixDec internal usdc;

    address internal treasury = address(0x7001);
    address internal buybackVault = address(0x7002);
    address internal creator = address(0xC001);
    address internal trustedRouter = address(0xB001);
    address internal untrustedCaller = address(0xB002);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal exemptUser = address(0xE001);

    function setUp() public {
        pm = new MockV4PoolManager();
        divFactory = new MockHolderDividendFactoryV2();
        launchToken = new MockERC20V2("OKPad V2 Launch", "OV2", 1_000_000 ether);
        usdc = new MockERC20SixDec(10_000_000 * 1e6);

        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(address(pm), treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(initCode);

        bytes32 salt;
        for (uint256 i = 0; i < 100_000; i++) {
            bytes32 candidate = bytes32(i);
            address predicted = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), candidate, initCodeHash))))
            );
            if (V4HookFlags.hasExactPermissions(predicted, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS)) {
                salt = candidate;
                break;
            }
        }

        hook = new OKPadV2Hook{salt: salt}(address(pm), treasury, buybackVault, address(0));
        factory = new OKPadV2Factory(address(pm), address(hook), treasury, address(divFactory));
        hook.setFactory(address(factory));
        hook.setTrustedRouter(trustedRouter, true);
    }

    function _usdcPoolParams(bool antiMev, uint16 maxSwapBps)
        internal
        view
        returns (IOKPadV2Factory.LaunchV2Params memory p)
    {
        address[] memory exempt = new address[](1);
        exempt[0] = exemptUser;
        p = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(launchToken),
            quoteToken: address(usdc),
            feeRecipient: creator,
            partnerFeeRecipient: address(0),
            partnerFeeBps: 0,
            buyTaxBps: 200,
            sellTaxBps: 300,
            baseFeePips: 10_000,
            launchFeePips: 250_000,
            tickSpacing: 60,
            sqrtPriceX96: 79228162514264337593543950336,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Medium20s,
            modules: IOKPadV2Hook.HookModules({
                antiMev: antiMev,
                autoBurn: false,
                deepenLp: false,
                autoBurnBps: 0,
                deepenLpBps: 0,
                antiMevMaxSwapBps: maxSwapBps
            }),
            holderDividendsEnabled: false,
            editableProfile: false,
            metadataURI: "ipfs://v2-sec",
            exemptWallets: exempt
        });
    }

    /// @notice Fix 4A: afterSwap never adds unbacked phantom accounting and never double-counts with depositAndAccrueFee.
    function test_Fix4A_NoPhantomAccountingOrDoubleCounting() public {
        vm.prank(creator);
        (PoolId id, PoolKey memory key,) = factory.registerAndInitializePool(_usdcPoolParams(false, 0));

        bool launchIsToken0 = Currency.unwrap(key.currency0) == address(launchToken);
        SwapParams memory sp = SwapParams({zeroForOne: !launchIsToken0, amountSpecified: -1000 * 1e6, sqrtPriceLimitX96: 0});
        BalanceDelta delta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(5_000 ether, -1000 * 1e6)
            : V4DeltaLibrary.toBalanceDelta(-1000 * 1e6, 5_000 ether);

        pm.callAfterSwap(key, alice, sp, delta, "");
        assertEq(hook.getPoolAccounting(id).totalFeesAccrued, 0, "afterSwap must not accrue phantom fees");

        // Real ERC-20 fee deposit increments accounting exactly once
        usdc.approve(address(hook), 100 * 1e6);
        hook.depositAndAccrueFee(id, address(usdc), 100 * 1e6);
        IOKPadV2Hook.PoolFeeAccounting memory acc = hook.getPoolAccounting(id);
        assertEq(acc.totalFeesAccrued, 100 * 1e6);
        assertEq(acc.creatorFeesAccrued, 70 * 1e6);
        assertEq(acc.treasuryFeesAccrued, 10 * 1e6);
        assertEq(acc.buybackFeesAccrued, 20 * 1e6);
    }

    /// @notice Fix 4B: Trusted routers attribute swaps to end-user trader; untrusted callers cannot spoof hookData.
    function test_Fix4B_TrustedRouterAttribution_And_AntiSpoof() public {
        vm.prank(creator);
        (PoolId id, PoolKey memory key,) = factory.registerAndInitializePool(_usdcPoolParams(true, 100));

        SwapParams memory sp = SwapParams({zeroForOne: true, amountSpecified: -10 * 1e6, sqrtPriceLimitX96: 0});

        // Trusted router can submit Alice and Bob in the SAME block without throttling the shared router
        (,, uint24 feeAlice) = pm.callBeforeSwap(key, trustedRouter, sp, abi.encode(alice));
        (,, uint24 feeBob) = pm.callBeforeSwap(key, trustedRouter, sp, abi.encode(bob));
        assertEq(feeAlice & ~V4HookFlags.OVERRIDE_FEE_FLAG, 250_000);
        assertEq(feeBob & ~V4HookFlags.OVERRIDE_FEE_FLAG, 250_000);

        // Second swap by Alice through trusted router in same block reverts AntiMevSameBlockThrottle
        vm.expectRevert(OKPadV2Hook.AntiMevSameBlockThrottle.selector);
        pm.callBeforeSwap(key, trustedRouter, sp, abi.encode(alice));

        // Exempt user routed through trusted router gets base fee (10_000) and bypasses same-block throttle
        (,, uint24 feeExempt) = pm.callBeforeSwap(key, trustedRouter, sp, abi.encode(exemptUser));
        assertEq(feeExempt & ~V4HookFlags.OVERRIDE_FEE_FLAG, 10_000);
        pm.callBeforeSwap(key, trustedRouter, sp, abi.encode(exemptUser));

        // Untrusted caller attempting to spoof exemptUser in hookData STILL pays launch fee & gets throttled
        (,, uint24 feeSpoof) = pm.callBeforeSwap(key, untrustedCaller, sp, abi.encode(exemptUser));
        assertEq(feeSpoof & ~V4HookFlags.OVERRIDE_FEE_FLAG, 250_000);
        vm.expectRevert(OKPadV2Hook.AntiMevSameBlockThrottle.selector);
        pm.callBeforeSwap(key, untrustedCaller, sp, abi.encode(exemptUser));

        // Non-deployer cannot whitelist a router
        vm.prank(alice);
        vm.expectRevert(OKPadV2Hook.OnlyDeployer.selector);
        hook.setTrustedRouter(untrustedCaller, true);
        assertFalse(hook.trustedRouters(untrustedCaller));
        assertTrue(PoolId.unwrap(id) != bytes32(0));
    }

    /// @notice Fix 4C: 6-decimal USDC buy exceeding 1% of 18-dec launchToken supply reverts in afterSwap.
    function test_Fix4C_AntiMevMaxSwapCap_SixDecimalQuoteAccuracy() public {
        vm.prank(creator);
        (, PoolKey memory key,) = factory.registerAndInitializePool(_usdcPoolParams(true, 100)); // 1% of 1M = 10_000 ether

        bool launchIsToken0 = Currency.unwrap(key.currency0) == address(launchToken);

        // Exact-input buy of 500 USDC (500_000_000 = 5e8, tiny compared to 10_000e18!)
        // that receives 15_000 ether of launchToken (> 1% cap!) MUST revert AntiMevMaxSwapExceeded.
        SwapParams memory buySp = SwapParams({zeroForOne: !launchIsToken0, amountSpecified: -500 * 1e6, sqrtPriceLimitX96: 0});
        BalanceDelta oversizedDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(15_000 ether, -500 * 1e6)
            : V4DeltaLibrary.toBalanceDelta(-500 * 1e6, 15_000 ether);

        pm.callBeforeSwap(key, alice, buySp, "");
        vm.expectRevert(OKPadV2Hook.AntiMevMaxSwapExceeded.selector);
        pm.callAfterSwap(key, alice, buySp, oversizedDelta, "");

        // Swap receiving 9_999 ether of launchToken (<= 1% cap) succeeds
        BalanceDelta validDelta = launchIsToken0
            ? V4DeltaLibrary.toBalanceDelta(9_999 ether, -500 * 1e6)
            : V4DeltaLibrary.toBalanceDelta(-500 * 1e6, 9_999 ether);
        pm.callAfterSwap(key, alice, buySp, validDelta, "");
    }

    /// @notice Fix 4D: V2 ERC-20 creator fees cannot be transferred into an incompatible V1 HolderDividendPool.
    function test_Fix4D_GuardAgainstIncompatibleV1HolderDividendPool() public {
        MockV1FeeRouter v1FeeRouter = new MockV1FeeRouter();
        MockV1LaunchFactory v1Factory = new MockV1LaunchFactory(address(0x9999));
        MockV1HolderDividendPool v1Pool = new MockV1HolderDividendPool(address(v1FeeRouter), address(v1Factory));
        MockV1DividendFactoryForV2 v1DivFactory = new MockV1DividendFactoryForV2(address(v1Pool));

        // Deploy a fresh hook + factory wired to the incompatible V1 HolderDividendPool
        bytes memory initCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(address(pm), treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(initCode);
        bytes32 salt;
        for (uint256 i = 100_000; i < 200_000; i++) {
            bytes32 candidate = bytes32(i);
            address predicted = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), candidate, initCodeHash))))
            );
            if (V4HookFlags.hasExactPermissions(predicted, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS)) {
                salt = candidate;
                break;
            }
        }
        OKPadV2Hook hook2 = new OKPadV2Hook{salt: salt}(address(pm), treasury, buybackVault, address(0));
        OKPadV2Factory factory2 = new OKPadV2Factory(address(pm), address(hook2), treasury, address(v1DivFactory));
        hook2.setFactory(address(factory2));

        IOKPadV2Factory.LaunchV2Params memory p = _usdcPoolParams(false, 0);
        p.holderDividendsEnabled = true;

        vm.prank(creator);
        (PoolId id,,) = factory2.registerAndInitializePool(p);

        usdc.approve(address(hook2), 100 * 1e6);
        hook2.depositAndAccrueFee(id, address(usdc), 100 * 1e6);

        // V1 pool does NOT track USDC and v1Factory.quoteOf(launchToken) == address(0) -> MUST revert!
        assertFalse(hook2.isDividendRecipientCompatible(address(v1Pool), address(launchToken), address(usdc)));
        vm.expectRevert(OKPadV2Hook.UnsupportedDividendRewardAsset.selector);
        hook2.claimCreatorFees(id, address(usdc));
        assertEq(usdc.balanceOf(address(v1Pool)), 0, "Zero tokens locked in incompatible V1 pool");
        assertEq(hook2.claimableCreator(id, address(usdc)), 70 * 1e6, "Claimable balance preserved");

        // Once asset IS tracked on the dividend pool, claim succeeds cleanly
        v1Pool.setTracked(address(usdc), true);
        assertTrue(hook2.isDividendRecipientCompatible(address(v1Pool), address(launchToken), address(usdc)));
        uint256 claimed = hook2.claimCreatorFees(id, address(usdc));
        assertEq(claimed, 70 * 1e6);
        assertEq(usdc.balanceOf(address(v1Pool)), 70 * 1e6);
    }
}
