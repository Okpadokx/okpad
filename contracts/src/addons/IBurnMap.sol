// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The parts of an OKPad launch factory the map reads. V1.5 and V1.6 answer them the same way.
interface IMapFactory {
    /// @notice Whether the factory launched `token`.
    function isLaunchToken(address token) external view returns (bool);
    /// @notice Pair coin of `token`, or zero if the factory did not launch it.
    function quoteOf(address token) external view returns (address);
    /// @notice Extra tax of `token` in basis points, at most 500.
    function extraTaxBpsOf(address token) external view returns (uint16);
    /// @notice Wrapped OKB.
    function wokb() external view returns (address);
    /// @notice Uniswap V3 SwapRouter02 of the factory.
    function swapRouter() external view returns (address);
}

/// @notice The parts of an OKPad TaxRouter the map uses.
interface IMapTaxRouter {
    /// @notice Buys `token` with the attached OKB, takes the extra tax and sends the coins to the caller.
    function buyWithOkb(address token, uint256 minTokensOut) external payable returns (uint256 tokensOut);
    /// @notice Launch factory the tax router reads from.
    function factory() external view returns (address);
    /// @notice Wrapped OKB.
    function wokb() external view returns (address);
    /// @notice Uniswap V3 SwapRouter02 the tax router trades through.
    function swapRouter() external view returns (address);
}

/// @notice Addresses SwapRouter02 was deployed with.
interface IMapSwapRouter {
    /// @notice Uniswap V3 factory.
    function factory() external view returns (address);
    /// @notice Wrapped native token.
    function WETH9() external view returns (address);
}

/// @title IBurnMap
/// @notice One shared map of 100 tiles. Taking a tile buys an OKPad coin in its own pool and burns it.
interface IBurnMap {
    /// @notice An OKPad launch factory and the TaxRouter that belongs to it.
    struct Suite {
        address factory;
        address taxRouter;
    }

    /// @notice A tile. All fields are zero while nobody took it.
    struct Tile {
        address coin;
        address by;
        uint64 takenAt;
        uint128 paid;
    }

    /// @notice Totals of one coin: tiles it holds now, times a tile was taken for it, OKB spent and coins burned.
    struct CoinStats {
        uint32 tiles;
        uint32 captures;
        uint128 okbSpent;
        uint256 burned;
    }

    error UnknownTile();
    error UnknownCoin();
    error UnsupportedPair();
    error PriceTooLow();
    error PriceMoved();
    error Expired();
    error TooFewCoins();
    error PoolCannotFill();
    error InvalidSetup();

    event TileTaken(
        uint16 indexed tile,
        address indexed coin,
        address indexed by,
        address previousCoin,
        uint256 okbSpent,
        uint256 burned,
        uint256 nextPrice
    );
}
