// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The parts of the OKPad launch factory a burner reads.
interface IBurnerLaunchFactory {
    /// @notice Whether the factory launched `token`.
    function isLaunchToken(address token) external view returns (bool);
    /// @notice Address that receives the creator fees of `token`.
    function feeRecipientOf(address token) external view returns (address);
    /// @notice Pair coin of `token`.
    function quoteOf(address token) external view returns (address);
    /// @notice Account that launched `token`.
    function creatorOf(address token) external view returns (address);
    /// @notice Number of coins `creator` has launched.
    function creatorNonce(address creator) external view returns (uint256);
    /// @notice FeeRouter of the factory.
    function feeRouter() external view returns (address);
    /// @notice LpLocker of the factory.
    function lpLocker() external view returns (address);
    /// @notice Uniswap V3 factory.
    function v3Factory() external view returns (address);
    /// @notice Uniswap V3 SwapRouter02.
    function swapRouter() external view returns (address);
    /// @notice Wrapped OKB.
    function wokb() external view returns (address);
    /// @notice Contract that deploys the coins.
    function tokenDeployer() external view returns (address);
}

/// @notice The parts of FeeRouter a burner uses.
interface IBurnerFeeRouter {
    /// @notice OKB credited to `recipient`.
    function creatorFees(address recipient) external view returns (uint256);
    /// @notice Amount of `quote` credited to `recipient`.
    function creatorFeesQuote(address recipient, address quote) external view returns (uint256);
    /// @notice Pays the caller its OKB credit.
    function claimCreatorFees() external;
    /// @notice Pays the caller its credit in `quote`.
    function claimCreatorFeesQuote(address quote) external;
}

/// @notice The part of LpLocker a burner uses.
interface IBurnerLpLocker {
    /// @notice Collects the pool fees of `token` and routes them through FeeRouter.
    function collectFeesForToken(address token) external returns (uint256 routedOkb);
}

/// @notice The part of LaunchpadTokenDeployer the burner factory uses.
interface IBurnerTokenDeployer {
    /// @notice Address a coin with this name, symbol and salt has.
    function predict(string calldata name, string calldata symbol, bytes32 salt) external view returns (address);
}

/// @title ICoinBurner
/// @notice Fee recipient that buys and burns one coin.
interface ICoinBurner {
    error OnlyFactory();
    error AlreadyBound();
    error NotBound();
    error TooSoon();
    error NothingToBurn();
    error NoPriceHistory();
    error PriceTooHigh();
    error NothingBought();

    /// @notice Fees bought and burned the coin.
    event Burned(address indexed coin, address indexed caller, uint256 spent, uint256 burned);

    /// @notice Binds a new clone to its coin.
    function initialize(address coin) external;
    /// @notice Collects the coin's fees and buys and burns the coin with them.
    function burn() external returns (uint256 spent, uint256 burned);
}
