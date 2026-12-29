// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ILegacyHolderDividendFactory
/// @notice Deterministic CREATE2 factory deploying per-token HolderDividendPool clones.
interface ILegacyHolderDividendFactory {
    event PoolDeployed(address indexed launchToken, address indexed pool);

    function poolImplementation() external view returns (address);

    function feeRouter() external view returns (address);

    function launchFactory() external view returns (address);

    function poolOf(address launchToken) external view returns (address);

    function poolCount() external view returns (uint256);

    function poolAt(uint256 index) external view returns (address);

    function predictPool(address launchToken) external view returns (address);

    function deployPool(address launchToken) external returns (address pool);

    function ensurePool(address launchToken) external returns (address pool);
}
