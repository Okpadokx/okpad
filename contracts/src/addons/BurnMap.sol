// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {ISwapRouter02, IUniswapV3Factory} from "../interfaces/uniswap/IUniswapV3.sol";
import {IBurnMap, IMapFactory, IMapSwapRouter, IMapTaxRouter} from "./IBurnMap.sol";

/// @title BurnMap
/// @notice One shared map of 100 tiles (10 x 10, id = row * 10 + column). Taking a tile spends the caller's OKB on
///         the coin they play for, in that coin's own pool, and sends every coin bought to BURN_ADDRESS in the same
///         transaction. The map then shows that coin on the tile until someone takes it again.
/// @dev No owner, fee, prize, randomness, pause, upgrade or rescue function. Nothing can be changed after deployment.
///      The map holds no OKB and no coins between transactions. OKB or tokens sent to it by mistake are never counted
///      and cannot be recovered.
contract BurnMap is ReentrancyGuard, IBurnMap {
    using SafeERC20 for IERC20;

    /// @dev Two storage slots per tile. `paid` fits: uint96 holds 79 billion OKB.
    struct Slot {
        address coin;
        uint96 paid;
        address by;
        uint64 takenAt;
    }

    /// @notice Number of tiles, 100.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant TILES = 100;
    /// @notice Price of a free tile and the lowest price of any tile, 0.005 OKB.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MIN_PRICE = 0.005 ether;
    /// @notice Time in which the price of a taken tile falls back to MIN_PRICE, 24 hours in seconds.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant DECAY = 1 days;
    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Address that receives every coin bought.
    /// @dev Anyone can call. Never reverts.
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    /// @notice Wrapped OKB, the only pair coin supported.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;
    /// @notice Uniswap V3 SwapRouter02 used for coins without an extra tax.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;
    /// @notice Uniswap V3 factory of `swapRouter`, used to find a coin's pool.
    /// @dev Anyone can call. Never reverts.
    IUniswapV3Factory public immutable v3Factory;

    Suite[] internal _suites;
    mapping(uint256 tile => Slot) internal _tiles;
    mapping(address coin => CoinStats) internal _stats;

    /// @notice Fixes the OKPad factories, their tax routers, WOKB and SwapRouter02 for good.
    /// @param suites_ Launch factories whose coins can be played, each with its own TaxRouter.
    /// @param wokb_ Wrapped OKB.
    /// @param swapRouter_ Uniswap V3 SwapRouter02.
    /// @dev Reverts with `InvalidSetup` if the list is empty, a factory is listed twice, or a factory, tax router and
    ///      swap router do not name each other and the same WOKB. Also reverts if an address has no such contract.
    constructor(Suite[] memory suites_, address wokb_, address swapRouter_) {
        if (suites_.length == 0 || IMapSwapRouter(swapRouter_).WETH9() != wokb_) revert InvalidSetup();
        for (uint256 i; i < suites_.length; ++i) {
            Suite memory suite = suites_[i];
            IMapFactory factory = IMapFactory(suite.factory);
            IMapTaxRouter taxRouter = IMapTaxRouter(suite.taxRouter);
            if (
                factory.wokb() != wokb_ || factory.swapRouter() != swapRouter_ || taxRouter.wokb() != wokb_
                    || taxRouter.swapRouter() != swapRouter_ || taxRouter.factory() != suite.factory
            ) revert InvalidSetup();
            for (uint256 j; j < i; ++j) {
                if (suites_[j].factory == suite.factory) revert InvalidSetup();
            }
            _suites.push(suite);
        }
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        v3Factory = IUniswapV3Factory(IMapSwapRouter(swapRouter_).factory());
    }

    /// @notice Takes a tile for `coin`: spends all attached OKB on the coin in its own pool and burns what it buys.
    /// @dev Anyone can call. A coin can retake its own tile. OKB above the price is spent too and raises the next price.
    ///      For a coin with an extra tax, that tax is taken from the OKB first and goes to the coin's usual fee split.
    /// @param tile Tile id, below TILES.
    /// @param coin OKPad coin paired with OKB.
    /// @param maxPrice Highest tile price the caller accepts, in case someone takes the tile first.
    /// @param minCoinsOut Fewest coins the caller accepts to burn. The only protection against a moved pool price.
    /// @param deadline Last block timestamp at which the call may run.
    /// @return burned Coins that arrived at BURN_ADDRESS.
    /// @dev Reverts with `Expired` after `deadline`, `UnknownTile` for a bad id, `PriceMoved` if the price is above
    ///      `maxPrice`, `PriceTooLow` if less OKB than the price is attached, `UnknownCoin` if no listed factory launched
    ///      the coin, `UnsupportedPair` if it is not paired with OKB, `PoolCannotFill` if the pool cannot take all of the
    ///      OKB, and `TooFewCoins` if nothing or less than `minCoinsOut` was bought. Every revert returns all OKB.
    function take(uint16 tile, address coin, uint256 maxPrice, uint256 minCoinsOut, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 burned)
    {
        if (block.timestamp > deadline) revert Expired();
        uint256 price = priceOf(tile);
        if (price > maxPrice) revert PriceMoved();
        if (msg.value < price) revert PriceTooLow();
        (IMapFactory factory, address taxRouter) = _suiteOf(coin);
        if (address(factory) == address(0)) revert UnknownCoin();
        if (factory.quoteOf(coin) != wokb) revert UnsupportedPair();

        address previousCoin = _tiles[tile].coin;
        if (previousCoin != address(0)) _stats[previousCoin].tiles -= 1;
        _tiles[tile] = Slot(coin, SafeCast.toUint96(msg.value), msg.sender, uint64(block.timestamp));
        CoinStats storage stats = _stats[coin];
        stats.tiles += 1;
        stats.captures += 1;
        stats.okbSpent += uint128(msg.value);

        burned = _buyAndBurn(coin, factory.extraTaxBpsOf(coin), taxRouter);
        if (burned == 0 || burned < minCoinsOut) revert TooFewCoins();
        stats.burned += burned;

        emit TileTaken(tile, coin, msg.sender, previousCoin, msg.value, burned, priceOf(tile));
    }

    /// @notice OKB needed to take a tile now: MIN_PRICE if it is free, otherwise 125% of what was last paid, falling in
    ///         a straight line to MIN_PRICE over DECAY.
    /// @dev Anyone can call. Rounds up by less than one wei, so it never falls below MIN_PRICE.
    /// @param tile Tile id, below TILES.
    /// @dev Reverts with `UnknownTile` for a bad id.
    function priceOf(uint16 tile) public view returns (uint256) {
        if (tile >= TILES) revert UnknownTile();
        Slot storage slot = _tiles[tile];
        uint256 elapsed = block.timestamp - slot.takenAt;
        if (elapsed >= DECAY) return MIN_PRICE;
        uint256 start = uint256(slot.paid) * 125 / 100;
        return start - (start - MIN_PRICE) * elapsed / DECAY;
    }

    /// @notice `count` tiles starting at `from`. `tiles(0, 100)` returns the whole map.
    /// @dev Anyone can call.
    /// @dev Reverts with `UnknownTile` if the range goes past the last tile.
    function tiles(uint16 from, uint16 count) external view returns (Tile[] memory list) {
        if (uint256(from) + count > TILES) revert UnknownTile();
        list = new Tile[](count);
        for (uint256 i; i < count; ++i) {
            Slot storage slot = _tiles[from + i];
            address coin = slot.coin;
            if (coin != address(0)) list[i] = Tile(coin, slot.by, slot.takenAt, slot.paid);
        }
    }

    /// @notice Totals of a coin, all zero if it never took a tile.
    /// @dev Anyone can call. Never reverts.
    function statsOf(address coin) external view returns (CoinStats memory) {
        return _stats[coin];
    }

    /// @notice Totals of several coins, in the order given.
    /// @dev Anyone can call. Never reverts for lists that fit into one call.
    function statsOfMany(address[] calldata coins) external view returns (CoinStats[] memory list) {
        list = new CoinStats[](coins.length);
        for (uint256 i; i < coins.length; ++i) {
            list[i] = _stats[coins[i]];
        }
    }

    /// @notice Whether `take` accepts the coin: launched by a listed factory and paired with OKB.
    /// @dev Anyone can call. Never reverts. Says nothing about the liquidity left in the pool.
    function supported(address coin) external view returns (bool) {
        (IMapFactory factory,) = _suiteOf(coin);
        return address(factory) != address(0) && factory.quoteOf(coin) == wokb;
    }

    /// @notice Launch factories and tax routers fixed at deployment.
    /// @dev Anyone can call. Never reverts.
    function suites() external view returns (Suite[] memory) {
        return _suites;
    }

    /// @dev Factory that launched `coin` and its tax router, or zeros.
    function _suiteOf(address coin) internal view returns (IMapFactory, address) {
        uint256 count = _suites.length;
        for (uint256 i; i < count; ++i) {
            address factory = _suites[i].factory;
            if (IMapFactory(factory).isLaunchToken(coin)) return (IMapFactory(factory), _suites[i].taxRouter);
        }
        return (IMapFactory(address(0)), address(0));
    }

    /// @dev Spends msg.value on `coin`. `burned` is what the burn address gained. A pool that runs out of coins takes
    ///      only part of the OKB and the routers would keep the rest, so the pool must have received all of it.
    function _buyAndBurn(address coin, uint256 taxBps, address taxRouter) internal returns (uint256 burned) {
        address pool = v3Factory.getPool(coin, wokb, POOL_FEE);
        uint256 burnedBefore = IERC20(coin).balanceOf(BURN_ADDRESS);
        uint256 poolBefore = IERC20(wokb).balanceOf(pool);

        if (taxBps == 0) {
            swapRouter.exactInputSingle{value: msg.value}(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: wokb,
                    tokenOut: coin,
                    fee: POOL_FEE,
                    recipient: BURN_ADDRESS,
                    amountIn: msg.value,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0
                })
            );
        } else {
            uint256 heldBefore = IERC20(coin).balanceOf(address(this));
            IMapTaxRouter(taxRouter).buyWithOkb{value: msg.value}(coin, 0);
            IERC20(coin).safeTransfer(BURN_ADDRESS, IERC20(coin).balanceOf(address(this)) - heldBefore);
        }

        uint256 swapIn = msg.value - msg.value * taxBps / 10_000;
        if (IERC20(wokb).balanceOf(pool) - poolBefore < swapIn) revert PoolCannotFill();
        burned = IERC20(coin).balanceOf(BURN_ADDRESS) - burnedBefore;
    }
}
