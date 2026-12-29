// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ILaunchpadTokenDeployer {
    error OnlyFactory();
    error FactoryAlreadySet();
    error ZeroAddress();

    event FactorySet(address indexed factory);

    function factory() external view returns (address);
    function factoryLocked() external view returns (bool);

    function setFactory(address factory_) external;
    function predict(string calldata name, string calldata symbol, bytes32 salt) external view returns (address);
    function deploy(string calldata name, string calldata symbol, bytes32 salt) external returns (address token);
}
