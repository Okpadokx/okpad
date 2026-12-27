// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IDirectLaunchFactory {
    function isLaunchToken(address token) external view returns (bool);

    function feeRecipientOf(address token) external view returns (address);

    function quoteOf(address token) external view returns (address);

    function extraTaxBpsOf(address token) external view returns (uint16);

    function predictToken(address creator, string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        returns (address);
}
