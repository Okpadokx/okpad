// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    Currency,
    PoolId,
    PoolKey,
    IHooks,
    IPoolManager,
    V4HookFlags,
    V4PoolIdLibrary
} from "./interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "./interfaces/IOKPadV2Hook.sol";
import {IOKPadV2Factory} from "./interfaces/IOKPadV2Factory.sol";
import {ILegacyHolderDividendFactory} from "./interfaces/ILegacyHolderDividendFactory.sol";

/// @title OKPadV2Factory
/// @notice Registers and initializes OKPad V2 pools on Uniswap V4 PoolManager, enforces
///         binary Holder Dividends routing, optional immutable Anti-Sniper Opening Fee Decay,
///         editableProfile immutability, partner fee hook-in, and provides deterministic CREATE2
///         hook salt mining helpers.
contract OKPadV2Factory is IOKPadV2Factory {
    using V4PoolIdLibrary for PoolKey;

    IPoolManager public immutable poolManager;
    IOKPadV2Hook public immutable hook;
    address public immutable feeRouter;
    ILegacyHolderDividendFactory public immutable holderDividendFactory;

    mapping(PoolId => LaunchRecord) private _records;
    PoolId[] private _launchPoolIds;

    error ZeroAddress();
    error IdenticalTokens();
    error InvalidTickSpacing();
    error InvalidSqrtPrice();
    error HolderDividendFactoryNotSet();
    error LaunchNotFound();
    error ProfileImmutable();
    error Unauthorized();
    error HookSaltNotFound();

    constructor(address poolManager_, address hook_, address feeRouter_, address holderDividendFactory_) {
        if (poolManager_ == address(0) || hook_ == address(0) || feeRouter_ == address(0)) {
            revert ZeroAddress();
        }
        poolManager = IPoolManager(poolManager_);
        hook = IOKPadV2Hook(hook_);
        feeRouter = feeRouter_;
        holderDividendFactory = ILegacyHolderDividendFactory(holderDividendFactory_);
    }

    /// @inheritdoc IOKPadV2Factory
    function registerAndInitializePool(LaunchV2Params calldata params)
        external
        override
        returns (PoolId poolId, PoolKey memory key, int24 tick)
    {
        return _registerAndInitializePool(
            params, false, IOKPadV2Hook.AntiSniperParams({enabled: false, openingFeeBps: 0, decayDurationSeconds: 0})
        );
    }

    /// @inheritdoc IOKPadV2Factory
    function registerAndInitializePoolWithAntiSniper(
        LaunchV2Params calldata params,
        IOKPadV2Hook.AntiSniperParams calldata antiSniper
    ) external override returns (PoolId poolId, PoolKey memory key, int24 tick) {
        return _registerAndInitializePool(params, true, antiSniper);
    }

    function _registerAndInitializePool(
        LaunchV2Params calldata params,
        bool useCustomAntiSniper,
        IOKPadV2Hook.AntiSniperParams memory antiSniper
    ) internal returns (PoolId poolId, PoolKey memory key, int24 tick) {
        if (params.launchToken == address(0) || params.quoteToken == address(0)) revert ZeroAddress();
        if (params.launchToken == params.quoteToken) revert IdenticalTokens();
        if (params.tickSpacing <= 0) revert InvalidTickSpacing();
        if (params.sqrtPriceX96 == 0) revert InvalidSqrtPrice();

        // Binary Holder Dividends rule:
        // Either 100% of the 70% creator share routes to the token's deterministic HolderDividendPool,
        // or 100% of it routes to the creator's chosen feeRecipient. No partial splits.
        address resolvedFeeRecipient;
        if (params.holderDividendsEnabled) {
            if (address(holderDividendFactory) == address(0)) revert HolderDividendFactoryNotSet();
            resolvedFeeRecipient = holderDividendFactory.ensurePool(params.launchToken);
        } else {
            resolvedFeeRecipient = params.feeRecipient == address(0) ? msg.sender : params.feeRecipient;
        }

        (address token0, address token1) = params.launchToken < params.quoteToken
            ? (params.launchToken, params.quoteToken)
            : (params.quoteToken, params.launchToken);

        key = PoolKey({
            currency0: Currency.wrap(token0),
            currency1: Currency.wrap(token1),
            fee: V4HookFlags.DYNAMIC_FEE_FLAG,
            tickSpacing: params.tickSpacing,
            hooks: IHooks(address(hook))
        });

        poolId = key.toId();

        IOKPadV2Hook.RegisterPoolParams memory regParams = IOKPadV2Hook.RegisterPoolParams({
            poolId: poolId,
            launchToken: params.launchToken,
            quoteToken: params.quoteToken,
            creator: msg.sender,
            feeRecipient: resolvedFeeRecipient,
            partnerFeeRecipient: params.partnerFeeRecipient,
            partnerFeeBps: params.partnerFeeBps,
            buyTaxBps: params.buyTaxBps,
            sellTaxBps: params.sellTaxBps,
            baseFeePips: params.baseFeePips,
            launchFeePips: params.launchFeePips,
            antiSnipeMode: params.antiSnipeMode,
            modules: params.modules,
            holderDividendsEnabled: params.holderDividendsEnabled,
            exemptWallets: params.exemptWallets
        });

        if (useCustomAntiSniper) {
            hook.registerPoolWithAntiSniper(regParams, antiSniper);
        } else {
            hook.registerPool(regParams);
        }

        tick = poolManager.initialize(key, params.sqrtPriceX96);

        _records[poolId] = LaunchRecord({
            poolId: poolId,
            launchToken: params.launchToken,
            quoteToken: params.quoteToken,
            creator: msg.sender,
            feeRecipient: resolvedFeeRecipient,
            partnerFeeRecipient: params.partnerFeeRecipient,
            holderDividendsEnabled: params.holderDividendsEnabled,
            editableProfile: params.editableProfile,
            metadataURI: params.metadataURI,
            createdAt: uint64(block.timestamp)
        });
        _launchPoolIds.push(poolId);

        emit PoolLaunched(
            poolId,
            params.launchToken,
            msg.sender,
            resolvedFeeRecipient,
            params.partnerFeeRecipient,
            params.holderDividendsEnabled,
            params.editableProfile,
            tick
        );
    }

    /// @inheritdoc IOKPadV2Factory
    function updateMetadataURI(PoolId poolId, string calldata newMetadataURI) external override {
        LaunchRecord storage rec = _records[poolId];
        if (rec.createdAt == 0) revert LaunchNotFound();
        if (!rec.editableProfile) revert ProfileImmutable();
        if (msg.sender != rec.creator) revert Unauthorized();

        rec.metadataURI = newMetadataURI;
        emit MetadataUpdated(poolId, newMetadataURI);
    }

    /// @inheritdoc IOKPadV2Factory
    function getLaunchRecord(PoolId poolId) external view override returns (LaunchRecord memory) {
        return _records[poolId];
    }

    /// @inheritdoc IOKPadV2Factory
    function launchCount() external view override returns (uint256) {
        return _launchPoolIds.length;
    }

    /// @inheritdoc IOKPadV2Factory
    function launchPoolIdAt(uint256 index) external view override returns (PoolId) {
        return _launchPoolIds[index];
    }

    // -------------------------------------------------------------------------
    // Deterministic Uniswap V4 Hook Address / Salt Helpers (HookMiner-style)
    // -------------------------------------------------------------------------

    /// @inheritdoc IOKPadV2Factory
    function hasValidHookPermissions(address hookAddr) public pure override returns (bool) {
        return V4HookFlags.hasExactPermissions(hookAddr, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS);
    }

    /// @inheritdoc IOKPadV2Factory
    function predictHookAddress(address deployer, bytes32 salt, bytes32 initCodeHash)
        public
        pure
        override
        returns (address)
    {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))));
    }

    /// @inheritdoc IOKPadV2Factory
    function findHookSalt(address deployer, bytes32 initCodeHash, uint256 maxIterations)
        external
        pure
        override
        returns (bytes32 salt, address hookAddr)
    {
        for (uint256 i = 0; i < maxIterations; i++) {
            salt = bytes32(i);
            hookAddr = predictHookAddress(deployer, salt, initCodeHash);
            if (hasValidHookPermissions(hookAddr)) {
                return (salt, hookAddr);
            }
        }
        revert HookSaltNotFound();
    }
}
