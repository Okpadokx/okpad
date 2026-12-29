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

    function owner() external view returns (address);
    function poolImplementation() external view returns (address);
    function feeRouter() external view returns (address);
    function launchFactory() external view returns (address);
    function lpLocker() external view returns (address);
    function swapRouter() external view returns (address);
    function positionManager() external view returns (address);
    function v3Factory() external view returns (address);
    function wokb() external view returns (address);
    function taxRouter() external view returns (address);

    function poolOf(address launchToken) external view returns (address);
    function poolCount() external view returns (uint256);
    function poolAt(uint256 index) external view returns (address);

    function setTaxRouter(address taxRouter_) external;
    function predictPool(address launchToken) external view returns (address);

    /// @notice Callable ONLY by launchFactory during _launch().
    function deployPoolForLaunch(
        address launchToken,
        address v3Pool,
        address quote
    ) external returns (address pool);
}
