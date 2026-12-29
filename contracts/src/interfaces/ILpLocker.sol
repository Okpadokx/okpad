// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ILpLocker
/// @notice External surface of the deployed OKPad V1 LpLocker on X Layer Mainnet (196).
/// @dev The locker has no withdrawal, decrease-liquidity, or NFT transfer entry point.
///      Collected swap fees are the only value that leaves the locked position.
interface ILpLocker {
    function POOL_FEE() external view returns (uint24);

    function TWAP_WINDOW() external view returns (uint32);

    function MIN_TWAP_WINDOW() external view returns (uint32);

    function MAX_SLIPPAGE_BPS() external view returns (uint256);

    function positionManager() external view returns (address);

    function wokb() external view returns (address);

    function swapRouter() external view returns (address);

    function feeRouter() external view returns (address);

    function factory() external view returns (address);

    function factoryLocked() external view returns (bool);

    function owner() external view returns (address);

    function positionOf(address token) external view returns (uint256);

    function tokenOfPosition(uint256 tokenId) external view returns (address);

    function pendingTokenFees(address token) external view returns (uint256);

    function totalWokbFeesCollected() external view returns (uint256);

    function totalTokenFeesCollected() external view returns (uint256);

    function totalTokenFeesSwapped() external view returns (uint256);

    function setFactory(address factory_) external;

    function lockPosition(address token, uint256 tokenId) external;

    function collectFeesForToken(address token) external returns (uint256 routedOkb);

    function collectFeesForToken(address token, uint256 minQuoteOut) external returns (uint256 routedOkb);

    function collectFees(uint256 tokenId) external returns (uint256 routedOkb);

    function collectFees(uint256 tokenId, uint256 minQuoteOut) external returns (uint256 routedOkb);

    function swapPendingTokenFees(address token, uint256 amountIn, uint256 minQuoteOut)
        external
        returns (uint256 quoteOut);

    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data)
        external
        view
        returns (bytes4);
}
