// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {HolderDividendPool} from "./HolderDividendPool.sol";

/// @title HolderDividendFactory
/// @notice Deterministic CREATE2 factory for per-token HolderDividendPool clones.
/// @dev Allows creators and frontends to predict a launch's dividend vault address BEFORE calling
///      DirectLaunchFactory.launch(), pass it as feeRecipient so 100% of the 70% creator share routes
///      directly to token stakers, and deploy the clone permissionlessly with zero griefable parameters.
contract HolderDividendFactory {
    address public immutable poolImplementation;
    address public immutable feeRouter;
    address public immutable launchFactory;

    mapping(address => address) public poolOf;
    address[] private _allPools;

    error ZeroAddress();
    error PoolAlreadyDeployed();

    event PoolDeployed(address indexed launchToken, address indexed pool);

    constructor(address feeRouter_, address launchFactory_) {
        if (feeRouter_ == address(0) || launchFactory_ == address(0)) revert ZeroAddress();
        feeRouter = feeRouter_;
        launchFactory = launchFactory_;
        poolImplementation = address(new HolderDividendPool());
    }

    /// @notice Predict the deterministic HolderDividendPool address for a launch token.
    function predictPool(address launchToken) external view returns (address) {
        if (launchToken == address(0)) revert ZeroAddress();
        return Clones.predictDeterministicAddress(poolImplementation, _salt(launchToken), address(this));
    }

    /// @notice Deploy the deterministic HolderDividendPool clone for a launch token.
    function deployPool(address launchToken) external returns (address pool) {
        if (launchToken == address(0)) revert ZeroAddress();
        if (poolOf[launchToken] != address(0)) revert PoolAlreadyDeployed();
        pool = _deploy(launchToken);
    }

    /// @notice Idempotently return the existing pool or deploy it if not yet deployed.
    function ensurePool(address launchToken) external returns (address pool) {
        if (launchToken == address(0)) revert ZeroAddress();
        pool = poolOf[launchToken];
        if (pool == address(0)) {
            pool = _deploy(launchToken);
        }
    }

    function poolCount() external view returns (uint256) {
        return _allPools.length;
    }

    function poolAt(uint256 index) external view returns (address) {
        return _allPools[index];
    }

    function _deploy(address launchToken) internal returns (address pool) {
        pool = Clones.cloneDeterministic(poolImplementation, _salt(launchToken));
        HolderDividendPool(payable(pool)).initialize(launchToken, feeRouter, launchFactory);
        poolOf[launchToken] = pool;
        _allPools.push(pool);
        emit PoolDeployed(launchToken, pool);
    }

    function _salt(address launchToken) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(launchToken)));
    }
}
