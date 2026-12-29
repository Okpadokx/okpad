// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {V4HookFlags} from "../src/v2/interfaces/IV4PoolManagerMinimal.sol";
import {OKPadV2Hook} from "../src/v2/OKPadV2Hook.sol";
import {OKPadV2Factory} from "../src/v2/OKPadV2Factory.sol";

/// @notice Deterministic CREATE2 deployment helper for OKPadV2Hook + OKPadV2Factory
///         wired to live X Layer Mainnet (196) Uniswap V4 PoolManager & OKPad V1 infrastructure.
contract DeployOKPadV2 is Script {
    // Verified live X Layer Mainnet (196) Uniswap V4 addresses
    address internal constant XLAYER_V4_POOL_MANAGER = 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32;
    address internal constant XLAYER_V4_POSITION_MANAGER = 0xcF1EAFC6928dC385A342E7C6491d371d2871458b;
    address internal constant XLAYER_V4_QUOTER = 0x8928074CA1b241D8Ec02815881c1Af11E8bC5219;
    address internal constant XLAYER_V4_STATE_VIEW = 0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990;
    address internal constant XLAYER_V4_UNIVERSAL_ROUTER = 0xDa00aE15d3A71466517129255255db7c0c0956d3;

    // Verified live X Layer Mainnet (196) OKPad V1 addresses
    address internal constant XLAYER_FEE_ROUTER = 0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87;
    address internal constant XLAYER_HOLDER_DIVIDEND_FACTORY = 0x55E83fdbEc49Ed22a901C843b3c66f888568F91b;

    // Standard deterministic CREATE2 deployer proxy (available on X Layer 196 & Foundry)
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external returns (OKPadV2Hook hook, OKPadV2Factory factory) {
        address poolManager = vm.envOr("XLAYER_V4_POOL_MANAGER", XLAYER_V4_POOL_MANAGER);
        address feeRouter = vm.envOr("OKPAD_FEE_ROUTER", XLAYER_FEE_ROUTER);
        address dividendFactory = vm.envOr("OKPAD_HOLDER_DIVIDEND_FACTORY", XLAYER_HOLDER_DIVIDEND_FACTORY);
        address treasury = vm.envOr("OKPAD_TREASURY", feeRouter);
        address buybackVault = vm.envOr("OKPAD_BUYBACK_VAULT", feeRouter);

        bytes memory creationCode = abi.encodePacked(
            type(OKPadV2Hook).creationCode,
            abi.encode(poolManager, treasury, buybackVault, address(0))
        );
        bytes32 initCodeHash = keccak256(creationCode);

        (bytes32 salt, address predictedHook) = _mineHookSalt(CREATE2_DEPLOYER, initCodeHash, 200_000);

        vm.startBroadcast();
        hook = new OKPadV2Hook{salt: salt}(poolManager, treasury, buybackVault, address(0));
        require(address(hook) == predictedHook, "OKPadV2Hook CREATE2 address mismatch");
        require(
            V4HookFlags.hasExactPermissions(address(hook), V4HookFlags.OKPAD_V2_REQUIRED_FLAGS),
            "OKPadV2Hook permission bits mismatch"
        );

        factory = new OKPadV2Factory(poolManager, address(hook), feeRouter, dividendFactory);
        hook.setFactory(address(factory));
        vm.stopBroadcast();

        console2.log("OKPadV2Hook:", address(hook));
        console2.log("OKPadV2Hook salt:");
        console2.logBytes32(salt);
        console2.log("OKPadV2Factory:", address(factory));
        console2.log("Wired PoolManager:", poolManager);
        console2.log("Wired FeeRouter:", feeRouter);
        console2.log("Wired HolderDividendFactory:", dividendFactory);
    }

    function _mineHookSalt(address deployer, bytes32 initCodeHash, uint256 maxIterations)
        internal
        pure
        returns (bytes32 salt, address hookAddr)
    {
        for (uint256 i = 0; i < maxIterations; i++) {
            salt = bytes32(i);
            hookAddr = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))));
            if (V4HookFlags.hasExactPermissions(hookAddr, V4HookFlags.OKPAD_V2_REQUIRED_FLAGS)) {
                return (salt, hookAddr);
            }
        }
        revert("Hook salt not found");
    }
}
