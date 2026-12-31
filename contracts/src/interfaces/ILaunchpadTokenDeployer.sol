// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ILaunchpadTokenDeployer {
    error OnlyFactory();
    error FactoryAlreadySet();
    error ZeroAddress();

    event FactorySet(address indexed factory);

    /// @notice DirectLaunchFactory wired to this deployer and recorded as `factory` on every token it deploys.
    /// @dev Anyone can call. Never reverts.
    function factory() external view returns (address);
    /// @notice Whether `setFactory` has been called. Once true, the factory can never change.
    /// @dev Anyone can call. Never reverts.
    function factoryLocked() external view returns (bool);

    /// @notice Sets the DirectLaunchFactory once and locks it.
    /// @dev Only the owner can call. Can be called only once.
    /// @param factory_ DirectLaunchFactory address.
    /// @dev Reverts if the caller is not the owner, `FactoryAlreadySet` if the factory is already locked, and
    ///      `ZeroAddress` if `factory_` is zero.
    function setFactory(address factory_) external;
    /// @notice Returns the CREATE2 address a token with this name, symbol, and salt will have.
    /// @dev Anyone can call.
    /// @param name Token name.
    /// @param symbol Token symbol.
    /// @param salt CREATE2 salt.
    /// @return Predicted token address.
    /// @dev Reverts with `ZeroAddress` if the factory has not been set.
    function predict(string calldata name, string calldata symbol, bytes32 salt) external view returns (address);
    /// @notice Deploys a new LaunchpadToken with CREATE2 and mints its full supply to the factory.
    /// @dev Only the wired factory can call.
    /// @param name Token name.
    /// @param symbol Token symbol.
    /// @param salt CREATE2 salt.
    /// @return token Address of the new token.
    /// @dev Reverts with `OnlyFactory` if the factory is not set or the caller is not the factory, and if a
    ///      token was already deployed with the same salt, name, and symbol.
    function deploy(string calldata name, string calldata symbol, bytes32 salt) external returns (address token);
}
