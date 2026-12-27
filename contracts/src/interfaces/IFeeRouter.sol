// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IFeeRouter {
    function routeFee(address token, address feeRecipient) external payable;

    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external;

    function mainToken() external view returns (address);

    function mainTokenLocked() external view returns (bool);

    function platformTreasury() external view returns (address);
}
