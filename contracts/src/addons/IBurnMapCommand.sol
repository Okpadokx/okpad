// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IBurnMapCommand
/// @notice War chests that take BurnMap tiles for one coin on orders signed with an ML-DSA-65 (FIPS 204) key.
interface IBurnMapCommand {
    /// @notice A war chest. `keyHash` is keccak256 of the commander's 1,952-byte public key.
    struct Chest {
        address coin;
        address opener;
        uint128 balance;
        uint128 maxPerTile;
        uint64 nonce;
        bytes32 keyHash;
    }

    error UnknownChest();
    error UnsupportedCoin();
    error OnlyOpener();
    error ZeroAmount();
    error BadKeyLength();
    error BadSignatureLength();
    error WrongKey();
    error BadSignature();
    error OrderExpired();
    error AboveSpendLimit();
    error NotEnoughOkb();
    error PaymentFailed();

    event ChestOpened(uint256 indexed id, address indexed coin, address indexed opener, bytes32 keyHash);
    event ChestFunded(uint256 indexed id, address indexed from, uint256 amount);
    event OrderExecuted(
        uint256 indexed id, uint16 indexed tile, address indexed submitter, uint64 nonce, uint256 spend, uint256 burned
    );
    event ChestWithdrawn(uint256 indexed id, uint256 amount);
    event CommanderChanged(uint256 indexed id, bytes32 keyHash, uint128 maxPerTile);
}
