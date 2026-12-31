// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {LaunchpadToken} from "./LaunchpadToken.sol";
import {ILaunchpadTokenDeployer} from "./interfaces/ILaunchpadTokenDeployer.sol";

/// @title LaunchpadTokenDeployer
/// @notice Dedicated CREATE2 deployer for LaunchpadToken. Extracted from DirectLaunchFactory
///         so the factory does not embed LaunchpadToken creation bytecode under EIP-170.
contract LaunchpadTokenDeployer is Ownable2Step, ILaunchpadTokenDeployer {
    /// @notice Launch factory authorized to deploy tokens, or zero before setup.
    /// @dev Anyone can call. Never reverts.
    address public override factory;
    /// @notice Whether the launch factory has been permanently set.
    /// @dev Anyone can call. Never reverts.
    bool public override factoryLocked;

    /// @notice Deploys the token deployer with owner_ as its owner and no factory set.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with OwnableInvalidOwner if owner_ is zero.
    constructor(address owner_) Ownable(owner_) {}

    /// @notice Sets the launch factory once and permanently locks it.
    /// @dev Only the owner can call.
    /// @dev Reverts with OwnableUnauthorizedAccount for other callers, FactoryAlreadySet if a factory is already set,
    ///      or ZeroAddress if factory_ is zero.
    function setFactory(address factory_) external override onlyOwner {
        if (factoryLocked) revert FactoryAlreadySet();
        if (factory_ == address(0)) revert ZeroAddress();
        factory = factory_;
        factoryLocked = true;
        emit FactorySet(factory_);
    }

    /// @notice Computes the CREATE2 address of a LaunchpadToken with the given name, symbol and salt, tied to the
    ///         locked factory.
    /// @dev Anyone can call.
    /// @dev Reverts with ZeroAddress if no factory has been set.
    function predict(string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        override
        returns (address)
    {
        if (!factoryLocked) revert ZeroAddress();
        bytes memory initCode = abi.encodePacked(type(LaunchpadToken).creationCode, abi.encode(name, symbol, factory));
        bytes32 bytecodeHash = keccak256(initCode);
        return address(uint160(uint256(keccak256(abi.encodePacked(hex"ff", address(this), salt, bytecodeHash)))));
    }

    /// @notice Deploys a LaunchpadToken with CREATE2 using salt and mints its full supply to the factory.
    /// @dev Only the locked launch factory can call.
    /// @dev Reverts with OnlyFactory if no factory is set or the caller is not the factory. Reverts if the computed
    ///      address is already occupied or token creation fails.
    function deploy(string calldata name, string calldata symbol, bytes32 salt)
        external
        override
        returns (address token)
    {
        if (!factoryLocked || msg.sender != factory) revert OnlyFactory();
        token = address(new LaunchpadToken{salt: salt}(name, symbol, factory));
    }
}
