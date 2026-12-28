// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolId, IHooks} from "./IV4PoolManagerMinimal.sol";

/// @title IOKPadV2Hook
/// @notice Native OKPad V2 Uniswap V4 launchpad hook interface.
interface IOKPadV2Hook is IHooks {
    /// @notice Selectable linear anti-snipe fee decay windows.
    enum AntiSnipeMode {
        Off,
        Fast3s,
        Medium20s,
        Slow60s
    }

    /// @notice Optional custom Anti-Sniper Opening Fee Decay launch parameters.
    /// @dev When `enabled` is false, `openingFeeBps` and `decayDurationSeconds` must both be 0
    ///      and the pool uses flat BASE_FEE_BPS (100 bps = 1.00%) from block 1.
    ///      When `enabled` is true, `openingFeeBps` must be in [BASE_FEE_BPS, MAX_OPENING_FEE_BPS]
    ///      (100..9900 bps) and `decayDurationSeconds` must be in [MIN_DECAY_DURATION, MAX_DECAY_DURATION]
    ///      (5..120 seconds). All parameters are strictly immutable once registered.
    struct AntiSniperParams {
        bool enabled;
        uint16 openingFeeBps;
        uint64 decayDurationSeconds;
    }

    /// @notice Immutable on-chain Anti-Sniper Opening Fee Decay configuration for a pool.
    struct AntiSniperConfig {
        bool enabled;
        uint16 openingFeeBps;
        uint16 baseFeeBps;
        uint64 decayDurationSeconds;
        uint64 launchTimestamp;
        uint64 decayEndTimestamp;
    }

    /// @notice Modular hook toggles configured immutably at pool registration.
    struct HookModules {
        bool antiMev;
        bool autoBurn;
        bool deepenLp;
        uint16 autoBurnBps;
        uint16 deepenLpBps;
        uint16 antiMevMaxSwapBps;
    }

    /// @notice Immutable per-pool V2 configuration.
    struct PoolConfig {
        address launchToken;
        address quoteToken;
        address creator;
        address feeRecipient;
        address partnerFeeRecipient;
        uint16 partnerFeeBps;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint24 baseFeePips;
        uint24 launchFeePips;
        uint64 launchTimestamp;
        AntiSnipeMode antiSnipeMode;
        bool holderDividendsEnabled;
        bool registered;
        bool initialized;
        uint8 moduleFlags;
        uint16 autoBurnBps;
        uint16 deepenLpBps;
        uint16 antiMevMaxSwapBps;
    }

    /// @notice Cumulative per-pool fee accounting across all swap fee streams.
    struct PoolFeeAccounting {
        uint256 totalFeesAccrued;
        uint256 creatorFeesAccrued;
        uint256 treasuryFeesAccrued;
        uint256 partnerFeesAccrued;
        uint256 buybackFeesAccrued;
        uint256 autoBurnAccrued;
        uint256 deepenLpAccrued;
    }

    /// @notice Registration parameters passed from OKPadV2Factory.
    struct RegisterPoolParams {
        PoolId poolId;
        address launchToken;
        address quoteToken;
        address creator;
        address feeRecipient;
        address partnerFeeRecipient;
        uint16 partnerFeeBps;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint24 baseFeePips;
        uint24 launchFeePips;
        AntiSnipeMode antiSnipeMode;
        HookModules modules;
        bool holderDividendsEnabled;
        address[] exemptWallets;
    }

    event PoolRegistered(
        PoolId indexed poolId,
        address indexed launchToken,
        address indexed feeRecipient,
        AntiSnipeMode antiSnipeMode,
        uint8 moduleFlags,
        bool holderDividendsEnabled
    );

    event AntiSniperConfigured(
        PoolId indexed poolId,
        bool enabled,
        uint16 openingFeeBps,
        uint16 baseFeeBps,
        uint64 decayDurationSeconds
    );

    event PoolInitialized(PoolId indexed poolId, uint64 launchTimestamp);

    event SwapProcessed(
        PoolId indexed poolId,
        address indexed trader,
        bool isBuy,
        uint16 taxBps,
        uint24 effectiveFeePips,
        uint256 feeAmount
    );

    event FeeSplitAccrued(
        PoolId indexed poolId,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 partnerShare,
        uint256 buybackShare,
        uint256 autoBurnShare,
        uint256 deepenLpShare
    );

    event AutoBurnExecuted(PoolId indexed poolId, address indexed token, uint256 amount);
    event FeesClaimed(PoolId indexed poolId, address indexed recipient, address indexed asset, uint256 amount);

    function registerPool(RegisterPoolParams calldata params) external;

    function registerPoolWithAntiSniper(RegisterPoolParams calldata params, AntiSniperParams calldata antiSniper)
        external;

    function getPoolConfig(PoolId poolId) external view returns (PoolConfig memory);

    function getAntiSniperConfig(PoolId poolId) external view returns (AntiSniperConfig memory);

    function currentSwapFeeBps(PoolId poolId) external view returns (uint16);

    function quoteAntiSniperFeeBps(PoolId poolId, uint256 timestamp) external view returns (uint16);

    function computeAntiSniperFeeBps(
        uint16 openingFeeBps,
        uint64 decayDurationSeconds,
        uint64 launchTimestamp,
        uint256 currentTimestamp
    ) external pure returns (uint16);

    function antiSniperTimeRemaining(PoolId poolId) external view returns (uint64);

    function getPoolAccounting(PoolId poolId) external view returns (PoolFeeAccounting memory);

    function isSnipeExempt(PoolId poolId, address wallet) external view returns (bool);

    function exemptWalletCount(PoolId poolId) external view returns (uint256);

    function antiSnipeDuration(AntiSnipeMode mode) external pure returns (uint64);

    function quoteEffectiveFeePips(PoolId poolId, address trader, uint256 timestamp) external view returns (uint24);

    function quoteEffectiveTaxBps(PoolId poolId, bool isBuy) external view returns (uint16);

    function depositAndAccrueFee(PoolId poolId, address asset, uint256 amount) external;

    function claimCreatorFees(PoolId poolId, address asset) external returns (uint256 amount);

    function claimTreasuryFees(PoolId poolId, address asset) external returns (uint256 amount);

    function claimPartnerFees(PoolId poolId, address asset) external returns (uint256 amount);

    function claimBuybackFees(PoolId poolId, address asset) external returns (uint256 amount);

    function claimDeepenLpFees(PoolId poolId, address asset) external returns (uint256 amount);
}
