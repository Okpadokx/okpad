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
    address public override factory;
    bool public override factoryLocked;

    constructor(address owner_) Ownable(owner_) {}

    /// @notice One-time wiring to the canonical DirectLaunchFactory. Guarded by onlyOwner
    ///         so an uninitialized deployment cannot be front-run.
    function setFactory(address factory_) external override onlyOwner {
        if (factoryLocked) revert FactoryAlreadySet();
        if (factory_ == address(0)) revert ZeroAddress();
        factory = factory_;
        factoryLocked = true;
        emit FactorySet(factory_);
    }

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

    function deploy(string calldata name, string calldata symbol, bytes32 salt)
        external
        override
        returns (address token)
    {
        if (!factoryLocked || msg.sender != factory) revert OnlyFactory();
        token = address(new LaunchpadToken{salt: salt}(name, symbol, factory));
    }
}
