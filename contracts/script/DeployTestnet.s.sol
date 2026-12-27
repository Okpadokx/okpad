// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";

/// @notice X Layer Testnet 1952 does not host the verified Uniswap V3 deployment used by this launchpad.
contract DeployTestnet is Script {
    function run() external pure {
        revert("Uniswap V3 factory, position manager, and SwapRouter02 are live on X Layer Mainnet 196");
    }
}
