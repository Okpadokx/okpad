// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {CoinBurner} from "./CoinBurner.sol";
import {IBurnerLaunchFactory, IBurnerTokenDeployer} from "./ICoinBurner.sol";

/// @title CoinBurnerFactory
/// @notice Gives every coin its own burner address. The address is known before the coin exists, so a creator names
///         `burnerFor(predicted coin)` as fee recipient at launch. The burner is created later by anyone.
/// @dev No owner and no settings. Fees credited before the burner exists wait for it in FeeRouter.
contract CoinBurnerFactory {
    /// @notice OKPad launch factory whose coins are served.
    /// @dev Anyone can call. Never reverts.
    IBurnerLaunchFactory public immutable launchFactory;
    /// @notice CoinBurner that every burner is cloned from.
    /// @dev Anyone can call. Never reverts.
    address public immutable implementation;
    /// @notice Burner created for a coin, or zero.
    /// @dev Anyone can call. Never reverts.
    mapping(address coin => address burner) public burnerOf;

    error NotABurnerCoin();
    error StillPossible();

    /// @notice A burner was created for `coin`.
    event BurnerCreated(address indexed coin, address indexed burner);

    /// @notice Fixes the launch factory and deploys the implementation.
    /// @dev Reverts if the address does not answer as an OKPad launch factory.
    constructor(address launchFactory_) {
        launchFactory = IBurnerLaunchFactory(launchFactory_);
        implementation = address(new CoinBurner(launchFactory_));
    }

    /// @notice Burner address that belongs to `coin`, created or not.
    /// @dev Anyone can call. Never reverts. Says nothing about whether the coin exists or uses it.
    function burnerFor(address coin) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(coin));
    }

    /// @notice Whether `coin` was launched with its own burner as fee recipient.
    /// @dev Anyone can call. Never reverts.
    function usesBurner(address coin) public view returns (bool) {
        return launchFactory.isLaunchToken(coin) && launchFactory.feeRecipientOf(coin) == burnerFor(coin);
    }

    /// @notice Creates the burner of a coin that names it as fee recipient.
    /// @dev Anyone can call, once per coin.
    /// @dev Reverts with `NotABurnerCoin` if the coin does not name its burner, and if the burner already exists.
    function create(address coin) public returns (address burner) {
        if (!usesBurner(coin)) revert NotABurnerCoin();
        burner = _create(coin, coin);
    }

    /// @notice Burns with everything `coin` has earned, and creates its burner first if there is none.
    /// @dev Anyone can call; the caller receives nothing.
    /// @return spent Pair coins spent.
    /// @return burned Coins sent to the burn address.
    /// @dev Reverts like `create` for a coin that does not use its burner, and like CoinBurner's `burn`.
    function burn(address coin) external returns (uint256 spent, uint256 burned) {
        address burner = burnerOf[coin];
        if (burner == address(0)) burner = create(coin);
        return CoinBurner(payable(burner)).burn();
    }

    /// @notice Creates the burner of a coin whose address turned out different from the one its launch was prepared
    ///         for, because the creator launched another coin in between. The coin then names the burner of an address
    ///         that never became a coin and never can; this binds that burner to the coin that really launched.
    /// @dev Anyone can call. `name`, `symbol`, `salt` and `nonce` are those the launch was prepared with and prove
    ///      which address it expected.
    /// @dev Reverts with `NotABurnerCoin` if the coin does not name that burner, `StillPossible` if the expected
    ///      address is a coin or could still become one, and if the burner already exists.
    function createMoved(address coin, string calldata name, string calldata symbol, bytes32 salt, uint256 nonce)
        external
        returns (address burner)
    {
        if (!launchFactory.isLaunchToken(coin)) revert NotABurnerCoin();
        address creator = launchFactory.creatorOf(coin);
        address expected = IBurnerTokenDeployer(launchFactory.tokenDeployer()).predict(
            name, symbol, keccak256(abi.encode(creator, salt, nonce))
        );
        if (launchFactory.feeRecipientOf(coin) != burnerFor(expected)) revert NotABurnerCoin();
        if (launchFactory.isLaunchToken(expected) || launchFactory.creatorNonce(creator) <= nonce) {
            revert StillPossible();
        }
        burner = _create(expected, coin);
    }

    function _create(address key, address coin) internal returns (address burner) {
        burner = Clones.cloneDeterministic(implementation, _salt(key));
        burnerOf[coin] = burner;
        CoinBurner(payable(burner)).initialize(coin);
        emit BurnerCreated(coin, burner);
    }

    function _salt(address coin) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(coin)));
    }
}
