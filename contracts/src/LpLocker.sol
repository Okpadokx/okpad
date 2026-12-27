// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {INonfungiblePositionManager, ISwapRouter02, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";

/// @title LpLocker
/// @notice Forever-locked Uniswap V3 LP vault. Positions cannot be withdrawn, decreased, or transferred.
contract LpLocker is Ownable, ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    uint24 public constant POOL_FEE = 10_000;

    INonfungiblePositionManager public immutable positionManager;
    address public immutable wokb;
    ISwapRouter02 public immutable swapRouter;
    IFeeRouter public immutable feeRouter;

    IDirectLaunchFactory public factory;
    bool public factoryLocked;

    mapping(address => uint256) public positionOf;
    mapping(uint256 => address) public tokenOfPosition;
    mapping(address => uint256) public pendingTokenFees;

    uint256 public totalWokbFeesCollected;
    uint256 public totalTokenFeesCollected;
    uint256 public totalTokenFeesSwapped;

    error ZeroAddress();
    error FactoryAlreadySet();
    error OnlyFactory();
    error UnknownToken();
    error UnexpectedNft();
    error NothingToCollect();

    event FactorySet(address indexed factory);
    event PositionLocked(address indexed token, uint256 indexed tokenId);
    event FeesCollected(
        address indexed token,
        uint256 indexed tokenId,
        uint256 wokbFees,
        uint256 tokenFees,
        uint256 tokenFeesSwappedToWokb,
        uint256 routedOkb
    );
    event QuoteFeesCollected(
        address indexed token, address indexed quote, uint256 quoteFees, uint256 tokenFees, uint256 routedQuote
    );
    event TokenFeesPending(address indexed token, uint256 amount);

    constructor(address owner_, address positionManager_, address wokb_, address swapRouter_, address feeRouter_)
        Ownable(owner_)
    {
        if (
            positionManager_ == address(0) || wokb_ == address(0) || swapRouter_ == address(0) || feeRouter_ == address(0)
        ) revert ZeroAddress();
        positionManager = INonfungiblePositionManager(positionManager_);
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        feeRouter = IFeeRouter(feeRouter_);
    }

    function setFactory(address factory_) external onlyOwner {
        if (factoryLocked) revert FactoryAlreadySet();
        if (factory_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        factoryLocked = true;
        emit FactorySet(factory_);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(positionManager)) revert UnexpectedNft();
        if (!factoryLocked) revert UnexpectedNft();
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @notice Record a freshly minted LP NFT that the factory sent here. The NFT stays forever.
    function lockPosition(address token, uint256 tokenId) external {
        if (msg.sender != address(factory)) revert OnlyFactory();
        if (token == address(0)) revert ZeroAddress();
        if (positionManager.ownerOf(tokenId) != address(this)) revert UnexpectedNft();
        if (positionOf[token] != 0 || tokenOfPosition[tokenId] != address(0)) revert UnexpectedNft();
        (
            ,
            ,
            address token0,
            address token1,
            uint24 fee,
            ,
            ,
            uint128 liquidity,
            ,
            ,
            ,

        ) = positionManager.positions(tokenId);
        address quote = factory.quoteOf(token);
        if (quote == address(0)) quote = wokb;
        bool paired = (token0 == token && token1 == quote) || (token1 == token && token0 == quote);
        if (!paired || fee != POOL_FEE || liquidity == 0) revert UnexpectedNft();
        positionOf[token] = tokenId;
        tokenOfPosition[tokenId] = token;
        emit PositionLocked(token, tokenId);
    }

    function collectFeesForToken(address token) external returns (uint256 routedOkb) {
        uint256 tokenId = positionOf[token];
        if (tokenId == 0) revert UnknownToken();
        return collectFees(tokenId);
    }

    /// @notice Permissionless collect of accrued 1% V3 swap fees. Quote-side fees route 70/10/20.
    function collectFees(uint256 tokenId) public nonReentrant returns (uint256 routedOkb) {
        address token = tokenOfPosition[tokenId];
        if (token == address(0)) revert UnknownToken();
        address quote = factory.quoteOf(token);
        if (quote == address(0)) quote = wokb;

        (uint256 amount0, uint256 amount1) = positionManager.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        uint256 quoteFees = quote == _token0(tokenId) ? amount0 : amount1;
        uint256 tokenFees = quote == _token0(tokenId) ? amount1 : amount0;
        tokenFees += pendingTokenFees[token];
        pendingTokenFees[token] = 0;

        if (quoteFees == 0 && tokenFees == 0) revert NothingToCollect();

        totalTokenFeesCollected += tokenFees;

        uint256 swapped = 0;
        if (tokenFees > 0) {
            swapped = _swapTokenFees(token, quote, tokenFees);
            if (swapped == 0) {
                pendingTokenFees[token] = tokenFees;
                emit TokenFeesPending(token, tokenFees);
            } else {
                totalTokenFeesSwapped += tokenFees;
            }
        }

        if (quote == wokb) {
            totalWokbFeesCollected += quoteFees;
            uint256 wokbBalance = IERC20(wokb).balanceOf(address(this));
            uint256 nativeBefore = address(this).balance;
            if (wokbBalance > 0) {
                IWOKB(wokb).withdraw(wokbBalance);
            }
            routedOkb = address(this).balance - nativeBefore;
            if (routedOkb > 0) {
                feeRouter.routeFee{value: routedOkb}(token, factory.feeRecipientOf(token));
            }
            emit FeesCollected(token, tokenId, quoteFees, tokenFees, swapped, routedOkb);
        } else {
            uint256 routedQuote = IERC20(quote).balanceOf(address(this));
            if (routedQuote > 0) {
                IERC20(quote).forceApprove(address(feeRouter), routedQuote);
                feeRouter.routeFeeToken(token, factory.feeRecipientOf(token), quote, routedQuote);
            }
            emit QuoteFeesCollected(token, quote, quoteFees, tokenFees, routedQuote);
            routedOkb = 0;
        }
    }

    function _swapTokenFees(address token, address quote, uint256 amount) internal returns (uint256 quoteOut) {
        IERC20(token).forceApprove(address(swapRouter), amount);
        try swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: quote,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: amount,
                amountOutMinimum: 0,
                sqrtPriceLimitX96: 0
            })
        ) returns (uint256 amountOut) {
            quoteOut = amountOut;
        } catch {
            IERC20(token).forceApprove(address(swapRouter), 0);
            quoteOut = 0;
        }
    }

    function _token0(uint256 tokenId) internal view returns (address token0) {
        (
            ,
            ,
            token0,
            ,
            ,
            ,
            ,
            ,
            ,
            ,
            ,

        ) = positionManager.positions(tokenId);
    }

    receive() external payable {}
}
