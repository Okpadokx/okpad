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
    address public immutable poolImplementation;
    address public immutable feeRouter;
    address public immutable launchFactory;
    address public immutable lpLocker;
    address public immutable swapRouter;
    address public immutable positionManager;
    address public immutable v3Factory;
    address public immutable wokb;

    address public taxRouter;

    mapping(address => address) public poolOf;
    address[] private _allPools;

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

    function owner() public view override(Ownable, IHolderDividendFactory) returns (address) {
        return super.owner();
    }

    /// @notice One-time wiring of TaxRouter so newly deployed pools auto-exclude it.
    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouter != address(0)) revert TaxRouterAlreadySet();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        emit TaxRouterSet(taxRouter_);
    }

    /// @notice Predict the deterministic HolderDividendPool address for a launch token.
    function predictPool(address launchToken) external view returns (address) {
        if (launchToken == address(0)) revert ZeroAddress();
        return Clones.predictDeterministicAddress(poolImplementation, _salt(launchToken), address(this));
    }

    /// @notice Deploy and initialize the deterministic HolderDividendPool clone during launch.
    /// @dev Callable ONLY by launchFactory.
    function deployPoolForLaunch(address launchToken, address v3Pool, address quote)
        external
        returns (address pool)
    {
        if (msg.sender != launchFactory) revert OnlyLaunchFactory();
        if (launchToken == address(0) || v3Pool == address(0) || quote == address(0)) {
            revert ZeroAddress();
        }
        if (poolOf[launchToken] != address(0)) revert PoolAlreadyDeployed();

        address rewardAsset = quote == wokb ? address(0) : quote;
        pool = Clones.cloneDeterministic(poolImplementation, _salt(launchToken));

        address[] memory initialExcluded;
        if (taxRouter != address(0)) {
            initialExcluded = new address[](4);
            initialExcluded[0] = lpLocker;
            initialExcluded[1] = swapRouter;
            initialExcluded[2] = positionManager;
            initialExcluded[3] = taxRouter;
        } else {
            initialExcluded = new address[](3);
            initialExcluded[0] = lpLocker;
            initialExcluded[1] = swapRouter;
            initialExcluded[2] = positionManager;
        }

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

    function poolCount() external view returns (uint256) {
        return _allPools.length;
    }

    function poolAt(uint256 index) external view returns (address) {
        return _allPools[index];
    }

    function _salt(address launchToken) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(launchToken)));
    }
}
