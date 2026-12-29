// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface ILaunchpadToken is IERC20 {
    error OnlyFactory();
    error DividendPoolAlreadySet();
    error ZeroAddress();

    event DividendPoolSet(address indexed dividendPool);

    function MAX_SUPPLY() external view returns (uint256);
    function factory() external view returns (address);
    function dividendPool() external view returns (address);

    function setDividendPool(address dividendPool_) external;
    function burn(uint256 value) external;
}
