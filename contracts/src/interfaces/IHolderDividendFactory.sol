// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHolderDividendFactory {
    error ZeroAddress();
    error OnlyLaunchFactory();
    error PoolAlreadyDeployed();
    error TaxRouterAlreadySet();

    event PoolDeployed(
        address indexed launchToken,
        address indexed pool,
        address indexed v3Pool,
        address rewardAsset
    );
    event TaxRouterSet(address indexed taxRouter);

    /// @notice Current owner, the only address that can call `setTaxRouter`.
    /// @dev Anyone can call. Never reverts.
    function owner() external view returns (address);
    /// @notice HolderDividendPool implementation that every dividend pool is cloned from.
    /// @dev Anyone can call. Never reverts.
    function poolImplementation() external view returns (address);
    /// @notice FeeRouter that new dividend pools use to read routed fees.
    /// @dev Anyone can call. Never reverts.
    function feeRouter() external view returns (address);
    /// @notice DirectLaunchFactory. The only address allowed to call `deployPoolForLaunch`.
    /// @dev Anyone can call. Never reverts.
    function launchFactory() external view returns (address);
    /// @notice LpLocker, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    function lpLocker() external view returns (address);
    /// @notice Uniswap V3 SwapRouter02, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    function swapRouter() external view returns (address);
    /// @notice Uniswap V3 position manager, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    function positionManager() external view returns (address);
    /// @notice Uniswap V3 factory used by the protocol.
    /// @dev Anyone can call. Never reverts.
    function v3Factory() external view returns (address);
    /// @notice Wrapped OKB. A launch quoted in WOKB pays dividends in native OKB.
    /// @dev Anyone can call. Never reverts.
    function wokb() external view returns (address);
    /// @notice TaxRouter, excluded from rewards in every new dividend pool. Zero until `setTaxRouter` is called.
    /// @dev Anyone can call. Never reverts.
    function taxRouter() external view returns (address);

    /// @notice Dividend pool deployed for a launch token, or zero if none exists.
    /// @dev Anyone can call. Never reverts.
    /// @param launchToken Launch token to look up.
    /// @return Dividend pool address, or zero.
    function poolOf(address launchToken) external view returns (address);
    /// @notice Number of dividend pools deployed by this factory.
    /// @dev Anyone can call. Never reverts.
    /// @return Number of deployed dividend pools.
    function poolCount() external view returns (uint256);
    /// @notice Dividend pool at `index` in deployment order.
    /// @dev Anyone can call.
    /// @param index Zero-based index, lower than `poolCount()`.
    /// @return Dividend pool address.
    /// @dev Reverts with a panic if `index` is not lower than `poolCount()`.
    function poolAt(uint256 index) external view returns (address);

    /// @notice Sets the TaxRouter once, so every dividend pool deployed afterwards excludes it from rewards.
    /// @dev Only the owner can call. Can be called only once.
    /// @param taxRouter_ TaxRouter address.
    /// @dev Reverts if the caller is not the owner, if the TaxRouter was already set, or if `taxRouter_` is zero.
    function setTaxRouter(address taxRouter_) external;
    /// @notice Returns the deterministic dividend pool address for a launch token, deployed or not.
    /// @dev Anyone can call.
    /// @param launchToken Launch token whose pool address is computed.
    /// @return Predicted dividend pool address.
    /// @dev Reverts with `ZeroAddress` if `launchToken` is zero.
    function predictPool(address launchToken) external view returns (address);

    /// @notice Deploys and initializes the dividend pool clone for a launch token during its launch.
    /// @dev Only `launchFactory` can call. Rewards are paid in native OKB when `quote` is WOKB, otherwise in `quote`.
    /// @param launchToken Launch token the pool pays dividends to.
    /// @param v3Pool Uniswap V3 pool of the launch token.
    /// @param quote Quote asset of the launch.
    /// @return pool Address of the new dividend pool.
    /// @dev Reverts with `OnlyLaunchFactory` if the caller is not `launchFactory`, `ZeroAddress` if any input is
    ///      zero, `PoolAlreadyDeployed` if the token already has a pool, and if the TaxRouter has not been set.
    function deployPoolForLaunch(
        address launchToken,
        address v3Pool,
        address quote
    ) external returns (address pool);
}
