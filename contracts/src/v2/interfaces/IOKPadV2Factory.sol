// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolId, PoolKey} from "./IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "./IOKPadV2Hook.sol";

/// @title IOKPadV2Factory
/// @notice Factory registering and initializing OKPad V2 pools on Uniswap V4 PoolManager.
interface IOKPadV2Factory {
    struct LaunchV2Params {
        address launchToken;
        address quoteToken;
        address feeRecipient;
        address partnerFeeRecipient;
        uint16 partnerFeeBps;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint24 baseFeePips;
        uint24 launchFeePips;
        int24 tickSpacing;
        uint160 sqrtPriceX96;
        IOKPadV2Hook.AntiSnipeMode antiSnipeMode;
        IOKPadV2Hook.HookModules modules;
        bool holderDividendsEnabled;
        bool editableProfile;
        string metadataURI;
        address[] exemptWallets;
    }

    struct LaunchRecord {
        PoolId poolId;
        address launchToken;
        address quoteToken;
        address creator;
        address feeRecipient;
        address partnerFeeRecipient;
        bool holderDividendsEnabled;
        bool editableProfile;
        string metadataURI;
        uint64 createdAt;
    }

    event PoolLaunched(
        PoolId indexed poolId,
        address indexed launchToken,
        address indexed creator,
        address feeRecipient,
        address partnerFeeRecipient,
        bool holderDividendsEnabled,
        bool editableProfile,
        int24 initialTick
    );

    event MetadataUpdated(PoolId indexed poolId, string newMetadataURI);

    function registerAndInitializePool(LaunchV2Params calldata params)
        external
        returns (PoolId poolId, PoolKey memory key, int24 tick);

    function registerAndInitializePoolWithAntiSniper(
        LaunchV2Params calldata params,
        IOKPadV2Hook.AntiSniperParams calldata antiSniper
    ) external returns (PoolId poolId, PoolKey memory key, int24 tick);

    function updateMetadataURI(PoolId poolId, string calldata newMetadataURI) external;

    function getLaunchRecord(PoolId poolId) external view returns (LaunchRecord memory);

    function launchCount() external view returns (uint256);

    function launchPoolIdAt(uint256 index) external view returns (PoolId);

    function hasValidHookPermissions(address hookAddr) external pure returns (bool);

    function predictHookAddress(address deployer, bytes32 salt, bytes32 initCodeHash)
        external
        pure
        returns (address);

    function findHookSalt(address deployer, bytes32 initCodeHash, uint256 maxIterations)
        external
        pure
        returns (bytes32 salt, address hookAddr);
}
