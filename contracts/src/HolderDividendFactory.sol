// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IHolderDividendFactory} from "./interfaces/IHolderDividendFactory.sol";
import {IHolderDividendPool} from "./interfaces/IHolderDividendPool.sol";
import {HolderDividendPool} from "./HolderDividendPool.sol";

/// @title HolderDividendFactory
/// @notice Deterministic CREATE2 factory for per-token automatic HolderDividendPool clones.
/// @dev Pool deployment is gated to launchFactory so nobody can front-run clone creation with a
///      spoofed v3Pool or quote asset.
contract HolderDividendFactory is Ownable2Step, IHolderDividendFactory {
    /// @notice HolderDividendPool implementation that every dividend pool is cloned from.
    /// @dev Anyone can call. Never reverts.
    address public immutable poolImplementation;
    /// @notice FeeRouter that new dividend pools use to read routed fees.
    /// @dev Anyone can call. Never reverts.
    address public immutable feeRouter;
    /// @notice DirectLaunchFactory. The only address allowed to call `deployPoolForLaunch`.
    /// @dev Anyone can call. Never reverts.
    address public immutable launchFactory;
    /// @notice LpLocker, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    address public immutable lpLocker;
    /// @notice Uniswap V3 SwapRouter02, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    address public immutable swapRouter;
    /// @notice Uniswap V3 position manager, excluded from rewards in every new dividend pool.
    /// @dev Anyone can call. Never reverts.
    address public immutable positionManager;
    /// @notice Uniswap V3 factory used by the protocol.
    /// @dev Anyone can call. Never reverts.
    address public immutable v3Factory;
    /// @notice Wrapped OKB. A launch quoted in WOKB pays dividends in native OKB.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;

    error TaxRouterNotSet();

    /// @notice TaxRouter, excluded from rewards in every new dividend pool. Zero until `setTaxRouter` is called.
    /// @dev Anyone can call. Never reverts.
    address public taxRouter;

    /// @notice Dividend pool deployed for a launch token, or zero if none exists.
    /// @dev Anyone can call. Never reverts.
    mapping(address => address) public poolOf;
    address[] private _allPools;

    /// @notice Sets the owner and protocol contracts and deploys the HolderDividendPool implementation used for clones.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with OwnableInvalidOwner if owner_ is zero, or ZeroAddress if any other address argument is zero.
    ///      Also reverts if deploying the dividend pool implementation fails.
    constructor(
        address owner_,
        address feeRouter_,
        address launchFactory_,
        address lpLocker_,
        address swapRouter_,
        address positionManager_,
        address v3Factory_,
        address wokb_
    ) Ownable(owner_) {
        if (
            owner_ == address(0) ||
            feeRouter_ == address(0) ||
            launchFactory_ == address(0) ||
            lpLocker_ == address(0) ||
            swapRouter_ == address(0) ||
            positionManager_ == address(0) ||
            v3Factory_ == address(0) ||
            wokb_ == address(0)
        ) {
            revert ZeroAddress();
        }
        feeRouter = feeRouter_;
        launchFactory = launchFactory_;
        lpLocker = lpLocker_;
        swapRouter = swapRouter_;
        positionManager = positionManager_;
        v3Factory = v3Factory_;
        wokb = wokb_;
        poolImplementation = address(new HolderDividendPool());
    }

    /// @notice Current owner, the only address that can call `setTaxRouter`.
    /// @dev Anyone can call. Never reverts.
    /// @return Current owner address.
    function owner() public view override(Ownable, IHolderDividendFactory) returns (address) {
        return super.owner();
    }

    /// @notice Sets the TaxRouter once, so every dividend pool deployed afterwards excludes it from rewards.
    /// @dev Only the owner can call. Can be called only once.
    /// @param taxRouter_ TaxRouter address.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, `TaxRouterAlreadySet` if
    ///      the TaxRouter was already set, and `ZeroAddress` if `taxRouter_` is zero.
    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouter != address(0)) revert TaxRouterAlreadySet();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        emit TaxRouterSet(taxRouter_);
    }

    /// @notice Returns the deterministic dividend pool address for a launch token, deployed or not.
    /// @dev Anyone can call.
    /// @param launchToken Launch token whose pool address is computed.
    /// @return Predicted dividend pool address.
    /// @dev Reverts with `ZeroAddress` if `launchToken` is zero.
    function predictPool(address launchToken) external view returns (address) {
        if (launchToken == address(0)) revert ZeroAddress();
        return Clones.predictDeterministicAddress(poolImplementation, _salt(launchToken), address(this));
    }

    /// @notice Deploys and initializes the dividend pool clone for a launch token during its launch.
    /// @dev Only `launchFactory` can call. Rewards are paid in native OKB when `quote` is WOKB, otherwise in `quote`.
    /// @param launchToken Launch token the pool pays dividends to.
    /// @param v3Pool Uniswap V3 pool of the launch token.
    /// @param quote Quote asset of the launch.
    /// @return pool Address of the new dividend pool.
    /// @dev Reverts with `OnlyLaunchFactory` if the caller is not `launchFactory`, `ZeroAddress` if any input is
    ///      zero, `PoolAlreadyDeployed` if the token already has a pool, and `TaxRouterNotSet` if `setTaxRouter`
    ///      has not been called.
    function deployPoolForLaunch(address launchToken, address v3Pool, address quote)
        external
        returns (address pool)
    {
        if (msg.sender != launchFactory) revert OnlyLaunchFactory();
        if (launchToken == address(0) || v3Pool == address(0) || quote == address(0)) {
            revert ZeroAddress();
        }
        if (poolOf[launchToken] != address(0)) revert PoolAlreadyDeployed();
        if (taxRouter == address(0)) revert TaxRouterNotSet();

        address rewardAsset = quote == wokb ? address(0) : quote;
        pool = Clones.cloneDeterministic(poolImplementation, _salt(launchToken));

        address[] memory initialExcluded = new address[](4);
        initialExcluded[0] = lpLocker;
        initialExcluded[1] = swapRouter;
        initialExcluded[2] = positionManager;
        initialExcluded[3] = taxRouter;

        poolOf[launchToken] = pool;
        _allPools.push(pool);
        emit PoolDeployed(launchToken, pool, v3Pool, rewardAsset);

        IHolderDividendPool(pool).initialize(
            launchToken,
            rewardAsset,
            v3Pool,
            feeRouter,
            launchFactory,
            initialExcluded
        );
    }

    /// @notice Number of dividend pools deployed by this factory.
    /// @dev Anyone can call. Never reverts.
    /// @return Number of deployed dividend pools.
    function poolCount() external view returns (uint256) {
        return _allPools.length;
    }

    /// @notice Dividend pool at `index` in deployment order.
    /// @dev Anyone can call.
    /// @param index Zero-based index, lower than `poolCount()`.
    /// @return Dividend pool address.
    /// @dev Reverts with a panic if `index` is not lower than `poolCount()`.
    function poolAt(uint256 index) external view returns (address) {
        return _allPools[index];
    }

    function _salt(address launchToken) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(launchToken)));
    }
}
