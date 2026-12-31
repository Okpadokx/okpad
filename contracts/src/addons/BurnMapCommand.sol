// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {BurnMap} from "./BurnMap.sol";
import {IBurnMapCommand} from "./IBurnMapCommand.sol";

/// @title BurnMapCommand
/// @notice War chests for the Burn Map. Anyone opens a chest for a coin, puts OKB in it and names a commander by an
///         ML-DSA-65 public key. The commander signs orders off chain and never needs a wallet or OKB. Anyone can submit
///         a signed order and pays its gas. OKB leaves a chest in two ways only: into BurnMap to take a tile for the
///         chest's own coin, or back to the wallet that opened the chest.
/// @dev Signatures are checked by the ML-DSA-65 precompile of X Layer. Anything but its exact "valid" answer counts as
///      invalid, so on a chain without the precompile no order runs, and openers can still withdraw.
///      A lost or stolen commander key can spend the whole chest on tiles for its coin, up to `maxPerTile` per order.
///      It cannot send OKB anywhere else, but whoever uses it can hold the coin and sell into those purchases.
///      No owner, fee, pause, upgrade or rescue function.
contract BurnMapCommand is ReentrancyGuard, IBurnMapCommand {
    /// @notice ML-DSA-65 verifier precompile of X Layer. Input: public key, signature, message. Output: a 32-byte 1 or 0.
    /// @dev Anyone can call. Never reverts.
    address public constant VERIFIER = 0x786C617965720000000000000000000000000100;
    /// @notice Length of an ML-DSA-65 public key in bytes.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant PUBLIC_KEY_LENGTH = 1952;
    /// @notice Length of an ML-DSA-65 signature in bytes.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant SIGNATURE_LENGTH = 3309;
    /// @notice First word of every signed order, keccak256("OKPad Burn Map order v1").
    /// @dev Anyone can call. Never reverts.
    bytes32 public constant ORDER_DOMAIN = keccak256("OKPad Burn Map order v1");

    /// @notice Burn Map on which the chests take tiles.
    /// @dev Anyone can call. Never reverts.
    BurnMap public immutable map;
    /// @notice Number of chests opened. Ids run from 1 to this number.
    /// @dev Anyone can call. Never reverts.
    uint256 public chestCount;

    mapping(uint256 id => Chest) internal _chests;
    mapping(address coin => uint256[]) internal _chestsOf;

    /// @notice Binds the chests to one Burn Map for good.
    /// @dev Reverts if `map_` is not a Burn Map.
    constructor(BurnMap map_) {
        require(map_.TILES() > 0, "BurnMapCommand: map");
        map = map_;
    }

    /// @notice Opens a chest for `coin` with the attached OKB, which may be zero.
    /// @dev Anyone can call. The caller becomes the opener, the only wallet that can withdraw or change the commander.
    ///      The opener must be able to receive OKB, or it cannot withdraw.
    /// @param coin Coin the Burn Map supports. It never changes.
    /// @param publicKey ML-DSA-65 public key of the commander, 1,952 bytes. Only its hash is stored.
    /// @param maxPerTile Most OKB one order can spend. Below the map's MIN_PRICE no order can run.
    /// @return id Id of the new chest.
    /// @dev Reverts with `UnsupportedCoin` if the map does not take the coin, and `BadKeyLength` for any other key length.
    function open(address coin, bytes calldata publicKey, uint128 maxPerTile) external payable returns (uint256 id) {
        if (!map.supported(coin)) revert UnsupportedCoin();
        bytes32 keyHash = _keyHash(publicKey);
        id = ++chestCount;
        _chests[id] = Chest(coin, msg.sender, SafeCast.toUint128(msg.value), maxPerTile, 0, keyHash);
        _chestsOf[coin].push(id);
        emit ChestOpened(id, coin, msg.sender, keyHash);
        emit CommanderChanged(id, keyHash, maxPerTile);
        if (msg.value > 0) emit ChestFunded(id, msg.sender, msg.value);
    }

    /// @notice Adds the attached OKB to a chest. The OKB then belongs to the chest: only its opener can withdraw it.
    /// @dev Anyone can call. Reverts with `UnknownChest`, or `ZeroAmount` if no OKB is attached.
    function fund(uint256 id) external payable {
        Chest storage c = _existing(id);
        if (msg.value == 0) revert ZeroAmount();
        c.balance += SafeCast.toUint128(msg.value);
        emit ChestFunded(id, msg.sender, msg.value);
    }

    /// @notice Pays `amount` OKB from a chest to its opener. Works at any time, also when the verifier does not.
    /// @dev Only the opener can call. Reverts with `UnknownChest`, `OnlyOpener`, `ZeroAmount`, `NotEnoughOkb` if the chest
    ///      holds less, and `PaymentFailed` if the opener refuses the OKB.
    function withdraw(uint256 id, uint256 amount) external nonReentrant {
        Chest storage c = _openerOnly(id);
        if (amount == 0) revert ZeroAmount();
        if (amount > c.balance) revert NotEnoughOkb();
        c.balance -= uint128(amount);
        emit ChestWithdrawn(id, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }

    /// @notice Sets the commander key and the most one order can spend. Orders of a replaced key can no longer run.
    /// @dev Only the opener can call. Also raises the nonce by one, so an order for the current nonce is cancelled even if
    ///      the same key is set again. Orders the same key signed for later nonces stay valid: set a new key to cancel all.
    ///      Reverts with `UnknownChest`, `OnlyOpener`, and `BadKeyLength` unless the key has 1,952 bytes.
    function setCommander(uint256 id, bytes calldata publicKey, uint128 maxPerTile) external nonReentrant {
        Chest storage c = _openerOnly(id);
        bytes32 keyHash = _keyHash(publicKey);
        c.keyHash = keyHash;
        c.maxPerTile = maxPerTile;
        ++c.nonce;
        emit CommanderChanged(id, keyHash, maxPerTile);
    }

    /// @notice Runs an order the commander signed: takes `tile` for the chest's coin and burns what `spend` buys.
    /// @dev Anyone can call and pays the gas. An order runs once, in nonce order, and only with exactly the signed values.
    ///      An order that fails changes nothing and can be tried again until its deadline. To cancel an order, sign
    ///      another one with the same nonce and run it, or let the opener call `setCommander`.
    /// @param id Chest.
    /// @param tile Tile id. Its price must be at most `spend`.
    /// @param spend OKB to spend. All of it is spent, also when the tile costs less.
    /// @param minCoinsOut Fewest coins to burn, the protection against a moved pool price.
    /// @param deadline Last block timestamp at which the order can run.
    /// @param publicKey ML-DSA-65 public key of the commander.
    /// @param signature ML-DSA-65 signature (empty context) of the 32-byte `orderHash` with the chest's current nonce.
    /// @return burned Coins that arrived at the burn address.
    /// @dev Reverts with `UnknownChest`, `OrderExpired`, `AboveSpendLimit`, `NotEnoughOkb`, `BadKeyLength`,
    ///      `BadSignatureLength`, `WrongKey` if the key is not the commander's, `BadSignature` if the verifier does not
    ///      confirm the signature, and with any error of `BurnMap.take`.
    function execute(
        uint256 id,
        uint16 tile,
        uint256 spend,
        uint256 minCoinsOut,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external nonReentrant returns (uint256 burned) {
        Chest storage c = _existing(id);
        if (block.timestamp > deadline) revert OrderExpired();
        if (spend > c.maxPerTile) revert AboveSpendLimit();
        if (spend > c.balance) revert NotEnoughOkb();
        if (signature.length != SIGNATURE_LENGTH) revert BadSignatureLength();
        if (_keyHash(publicKey) != c.keyHash) revert WrongKey();
        uint64 nonce = c.nonce;
        if (!_verified(publicKey, signature, orderHash(id, tile, spend, minCoinsOut, nonce, deadline))) {
            revert BadSignature();
        }

        c.nonce = nonce + 1;
        c.balance -= uint128(spend);
        burned = map.take{value: spend}(tile, c.coin, spend, minCoinsOut, deadline);
        emit OrderExecuted(id, tile, msg.sender, nonce, spend, burned);
    }

    /// @notice The 32 bytes a commander signs. They bind the order to this chain, this contract, one chest and one nonce.
    /// @dev Anyone can call. Never reverts, also for chests and tiles that do not exist.
    function orderHash(uint256 id, uint16 tile, uint256 spend, uint256 minCoinsOut, uint64 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(ORDER_DOMAIN, block.chainid, address(this), id, tile, spend, minCoinsOut, nonce, deadline)
        );
    }

    /// @notice A chest, all zero if it does not exist.
    /// @dev Anyone can call. Never reverts.
    function chest(uint256 id) external view returns (Chest memory) {
        return _chests[id];
    }

    /// @notice Ids of all chests of a coin, oldest first. Opening chests is free, so use `chestPage` for long lists.
    /// @dev Anyone can call. Never reverts for lists that fit into one call.
    function chestsOf(address coin) external view returns (uint256[] memory) {
        return _chestsOf[coin];
    }

    /// @notice Number of chests of a coin.
    /// @dev Anyone can call. Never reverts.
    function chestCountOf(address coin) external view returns (uint256) {
        return _chestsOf[coin].length;
    }

    /// @notice Up to `count` chest ids of a coin, oldest first, starting at position `from`. Empty past the end.
    /// @dev Anyone can call. Never reverts for pages that fit into one call.
    function chestPage(address coin, uint256 from, uint256 count) external view returns (uint256[] memory ids) {
        uint256[] storage all = _chestsOf[coin];
        uint256 left = from < all.length ? all.length - from : 0;
        ids = new uint256[](count < left ? count : left);
        for (uint256 i; i < ids.length; ++i) {
            ids[i] = all[from + i];
        }
    }

    function _existing(uint256 id) internal view returns (Chest storage c) {
        c = _chests[id];
        if (c.opener == address(0)) revert UnknownChest();
    }

    function _openerOnly(uint256 id) internal view returns (Chest storage c) {
        c = _existing(id);
        if (msg.sender != c.opener) revert OnlyOpener();
    }

    function _keyHash(bytes calldata publicKey) internal pure returns (bytes32) {
        if (publicKey.length != PUBLIC_KEY_LENGTH) revert BadKeyLength();
        return keccak256(publicKey);
    }

    /// @dev True only if the verifier answers with exactly one word that is 1. A chain without the precompile answers
    ///      with success and no data.
    function _verified(bytes calldata publicKey, bytes calldata signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        (bool ok, bytes memory answer) = VERIFIER.staticcall(bytes.concat(publicKey, signature, digest));
        return ok && answer.length == 32 && abi.decode(answer, (uint256)) == 1;
    }
}
