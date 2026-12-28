// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {
    PoolId,
    PoolKey,
    SwapParams,
    BalanceDelta,
    V4HookFlags,
    V4DeltaLibrary
} from "../../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "../../src/v2/interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "../../src/v2/interfaces/IOKPadV2Factory.sol";
import {OKPadV2Hook} from "../../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../../src/v2/OKPadV2Factory.sol";
import {MockERC20V2, MockV4PoolManager, MockHolderDividendFactoryV2} from "./OKPadV2Hook.t.sol";

contract OKPadV2Handler is Test {
    MockV4PoolManager public pm;
    OKPadV2Hook public hook;
    MockERC20V2 public feeToken;
    PoolId public poolId;
    PoolKey public poolKey;

    address public trader = address(0x72AD32);
    address public exemptWallet = address(0xE1E0971);

    uint256 public totalDeposited;
    uint256 public lastQueriedTimestamp;
    uint24 public lastQueriedFee;

    constructor(
        MockV4PoolManager pm_,
        OKPadV2Hook hook_,
        MockERC20V2 feeToken_,
        PoolId poolId_,
        PoolKey memory poolKey_
    ) {
        pm = pm_;
        hook = hook_;
        feeToken = feeToken_;
        poolId = poolId_;
        poolKey = poolKey_;
        lastQueriedTimestamp = block.timestamp;
        lastQueriedFee = hook.quoteEffectiveFeePips(poolId, trader, block.timestamp);
    }

    function warpAndSwap(uint256 dt, uint96 notional, bool zeroForOne) external {
        dt = bound(dt, 0, 15);
        notional = uint96(bound(notional, 1e12, 10_000 ether));

        vm.warp(block.timestamp + dt);
        vm.roll(block.number + 1);

        uint24 feeNow = hook.quoteEffectiveFeePips(poolId, trader, block.timestamp);
        // Monotonicity check: fee never increases as time moves forward
        assertLe(feeNow, lastQueriedFee);
        lastQueriedTimestamp = block.timestamp;
        lastQueriedFee = feeNow;

        SwapParams memory sp = SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: -int256(uint256(notional)),
            sqrtPriceLimitX96: 0
        });
        pm.callBeforeSwap(poolKey, trader, sp, "");
        BalanceDelta delta = V4DeltaLibrary.toBalanceDelta(-int128(int256(uint256(notional))), int128(int256(uint256(notional))));
        pm.callAfterSwap(poolKey, trader, sp, delta, "");
    }

    function depositFees(uint96 amount) external {
        amount = uint96(bound(amount, 1, 50_000 ether));
        feeToken.mint(address(this), amount);
        feeToken.approve(address(hook), amount);
        hook.depositAndAccrueFee(poolId, address(feeToken), amount);
        totalDeposited += amount;
    }
}

contract OKPadV2InvariantTest is StdInvariant, Test {
    MockV4PoolManager internal pm;
    MockHolderDividendFactoryV2 internal dividendFactory;
    OKPadV2Hook internal hook;
    OKPadV2Factory internal factory;
    MockERC20V2 internal launchToken;
    MockERC20V2 internal quoteToken;
    OKPadV2Handler internal handler;

    PoolId internal poolId;
    uint24 internal constant BASE_FEE = 10_000;
    uint24 internal constant LAUNCH_FEE = 310_000;

    function setUp() public {
        vm.warp(1_700_000_000);
        pm = new MockV4PoolManager();
        dividendFactory = new MockHolderDividendFactoryV2();

        hook = new OKPadV2Hook(address(pm), address(0x7EA5), address(0xB07B), address(0));
        factory = new OKPadV2Factory(address(pm), address(hook), address(0xFEE2), address(dividendFactory));
        hook.setFactory(address(factory));

        launchToken = new MockERC20V2("Inv Launch", "INVL", 1_000_000 ether);
        quoteToken = new MockERC20V2("Inv Quote", "INVQ", 1_000_000 ether);

        address[] memory exempt = new address[](1);
        exempt[0] = address(0xE1E0971);

        IOKPadV2Factory.LaunchV2Params memory p = IOKPadV2Factory.LaunchV2Params({
            launchToken: address(launchToken),
            quoteToken: address(quoteToken),
            feeRecipient: address(0xC2EA),
            partnerFeeRecipient: address(0x9A27),
            partnerFeeBps: 300,
            buyTaxBps: 250,
            sellTaxBps: 450,
            baseFeePips: BASE_FEE,
            launchFeePips: LAUNCH_FEE,
            tickSpacing: 60,
            sqrtPriceX96: 79228162514264337593543950336,
            antiSnipeMode: IOKPadV2Hook.AntiSnipeMode.Slow60s,
            modules: IOKPadV2Hook.HookModules({
                antiMev: true,
                autoBurn: true,
                deepenLp: true,
                autoBurnBps: 1_500,
                deepenLpBps: 1_000,
                antiMevMaxSwapBps: 500
            }),
            holderDividendsEnabled: false,
            editableProfile: false,
            metadataURI: "ipfs://okpad-v2-inv",
            exemptWallets: exempt
        });

        PoolKey memory key;
        (poolId, key,) = factory.registerAndInitializePool(p);

        handler = new OKPadV2Handler(pm, hook, quoteToken, poolId, key);
        targetContract(address(handler));
    }

    /// @notice Exact wei-level conservation across all 6 fee accounting buckets.
    function invariant_FeeAccountingConservation() public view {
        IOKPadV2Hook.PoolFeeAccounting memory acc = hook.getPoolAccounting(poolId);
        uint256 sum = acc.creatorFeesAccrued + acc.treasuryFeesAccrued + acc.partnerFeesAccrued
            + acc.buybackFeesAccrued + acc.autoBurnAccrued + acc.deepenLpAccrued;
        assertEq(sum, acc.totalFeesAccrued);
    }

    /// @notice Deposited ERC-20 tokens are exactly conserved across hook claimables + DEAD_ADDRESS burns.
    function invariant_DepositedTokensConserved() public view {
        uint256 claimableSum = hook.claimableCreator(poolId, address(quoteToken))
            + hook.claimableTreasury(poolId, address(quoteToken))
            + hook.claimablePartner(poolId, address(quoteToken))
            + hook.claimableBuyback(poolId, address(quoteToken))
            + hook.claimableDeepenLp(poolId, address(quoteToken));
        uint256 burned = quoteToken.balanceOf(hook.DEAD_ADDRESS());

        assertEq(quoteToken.balanceOf(address(hook)), claimableSum);
        assertEq(claimableSum + burned, handler.totalDeposited());
    }

    /// @notice Anti-snipe effective fee is always bounded in [baseFeePips, launchFeePips],
    ///         monotonically non-increasing, and always baseFeePips for exempt wallets.
    function invariant_AntiSnipeFeeBoundsAndExemptInvariant() public view {
        IOKPadV2Hook.PoolConfig memory cfg = hook.getPoolConfig(poolId);
        uint256 t0 = cfg.launchTimestamp;

        uint24 feeNow = hook.quoteEffectiveFeePips(poolId, handler.trader(), block.timestamp);
        assertGe(feeNow, BASE_FEE);
        assertLe(feeNow, LAUNCH_FEE);

        uint24 feeAfter = hook.quoteEffectiveFeePips(poolId, handler.trader(), t0 + 60);
        assertEq(feeAfter, BASE_FEE);

        uint24 feeExempt = hook.quoteEffectiveFeePips(poolId, handler.exemptWallet(), t0);
        assertEq(feeExempt, BASE_FEE);
    }
}
