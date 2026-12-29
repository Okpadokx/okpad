// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ILpLocker
/// @notice External surface of the deployed OKPad V1 LpLocker on X Layer Mainnet (196).
/// @dev The locker has no withdrawal, decrease-liquidity, or NFT transfer entry point.
///      Collected swap fees are the only value that leaves the locked position.
interface ILpLocker {
    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    function POOL_FEE() external view returns (uint24);

    /// @notice Preferred TWAP window in seconds, 300, used for the price floor on token-side fee swaps.
    /// @dev Anyone can call. Never reverts.
    function TWAP_WINDOW() external view returns (uint32);

    /// @notice Shortest TWAP window in seconds, 60, accepted when 300 seconds of history is not available.
    /// @dev Anyone can call. Never reverts.
    function MIN_TWAP_WINDOW() external view returns (uint32);

    /// @notice Largest discount from the TWAP price allowed on token-side fee swaps, 500 bps (5%).
    /// @dev Anyone can call. Never reverts.
    function MAX_SLIPPAGE_BPS() external view returns (uint256);

    /// @notice Uniswap V3 position manager that holds the locked LP NFTs.
    /// @dev Anyone can call. Never reverts.
    function positionManager() external view returns (address);

    /// @notice Wrapped OKB.
    /// @dev Anyone can call. Never reverts.
    function wokb() external view returns (address);

    /// @notice Uniswap V3 SwapRouter02 used to swap token-side fees into the quote asset.
    /// @dev Anyone can call. Never reverts.
    function swapRouter() external view returns (address);

    /// @notice FeeRouter that receives collected fees and splits them 70/10/20.
    /// @dev Anyone can call. Never reverts.
    function feeRouter() external view returns (address);

    /// @notice DirectLaunchFactory wired to this locker.
    /// @dev Anyone can call. Never reverts.
    function factory() external view returns (address);

    /// @notice Whether `setFactory` has been called. Once true, the factory can never change.
    /// @dev Anyone can call. Never reverts.
    function factoryLocked() external view returns (bool);

    /// @notice Current owner of the locker.
    /// @dev Anyone can call. Never reverts.
    function owner() external view returns (address);

    /// @notice Locked LP NFT id for a launch token, or 0 if none.
    /// @dev Anyone can call. Never reverts.
    function positionOf(address token) external view returns (uint256);

    /// @notice Launch token for a locked LP NFT id, or zero if the id is not locked here.
    /// @dev Anyone can call. Never reverts.
    function tokenOfPosition(uint256 tokenId) external view returns (address);

    /// @notice Token-side fees collected but not yet swapped into the quote asset, waiting because the swap could not run within the price floor.
    /// @dev Anyone can call. Never reverts.
    function pendingTokenFees(address token) external view returns (uint256);

    /// @notice Total WOKB-side fees collected from WOKB-quoted positions.
    /// @dev Anyone can call. Never reverts.
    function totalWokbFeesCollected() external view returns (uint256);

    /// @notice Total token-side fees collected from locked positions.
    /// @dev Anyone can call. Never reverts.
    function totalTokenFeesCollected() external view returns (uint256);

    /// @notice Total token-side fees swapped into the quote asset.
    /// @dev Anyone can call. Never reverts.
    function totalTokenFeesSwapped() external view returns (uint256);

    /// @notice Sets the DirectLaunchFactory once and locks it.
    /// @dev Only the owner can call. Can be called only once.
    /// @param factory_ DirectLaunchFactory address.
    /// @dev Reverts if the caller is not the owner, if the factory is already locked, and if `factory_` is zero.
    function setFactory(address factory_) external;

    /// @notice Records a freshly minted LP NFT that the factory sent here. The NFT stays locked forever.
    /// @dev Only the wired factory can call.
    /// @param token Launch token the position belongs to.
    /// @param tokenId LP NFT id held by this locker.
    /// @dev Reverts if the caller is not the factory, if `token` is zero, if this locker does not own the NFT,
    ///      if the token or NFT is already recorded, or if the position is not the token's 1% pool with its
    ///      quote asset or has no liquidity.
    function lockPosition(address token, uint256 tokenId) external;

    /// @notice Collects accrued swap fees for a launch token, swaps token-side fees into the quote asset up to the
    ///         TWAP price limit, parks any unsold token fees, and routes the quote proceeds to FeeRouter.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    /// @param token Launch token whose locked position is collected.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts if the token has no locked position, if the caller is not allowed, or if there is nothing to
    ///      collect. If no TWAP is available, token-side fees are parked instead of swapped.
    function collectFeesForToken(address token) external returns (uint256 routedOkb);

    /// @notice Same as `collectFeesForToken(token)`, with a minimum quote output for the token-side fee swap.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    ///      If no TWAP is available, only the owner can make the swap happen by passing a nonzero minimum.
    /// @param token Launch token whose locked position is collected.
    /// @param minQuoteOut Minimum quote amount for the token-side fee swap. If the swap fails, the call reverts.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts if the token has no locked position, if the caller is not allowed, if there is nothing to
    ///      collect, if no TWAP is available and a non-owner passes a nonzero minimum, or if the swap fails or returns
    ///      less than the minimum.
    function collectFeesForToken(address token, uint256 minQuoteOut) external returns (uint256 routedOkb);

    /// @notice Collects accrued swap fees from a locked position, swaps token-side fees into the quote asset up to
    ///         the TWAP price limit, parks any unsold token fees, and routes the quote proceeds to FeeRouter.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    /// @param tokenId Locked LP NFT id.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts if the id is not locked here, if the caller is not allowed, or if there is nothing to collect.
    ///      If no TWAP is available, token-side fees are parked instead of swapped.
    function collectFees(uint256 tokenId) external returns (uint256 routedOkb);

    /// @notice Same as `collectFees(tokenId)`, with a minimum quote output for the token-side fee swap.
    /// @dev Anyone can call for tokens without dividends. For dividend tokens, only the token's dividend pool.
    ///      If no TWAP is available, only the owner can make the swap happen by passing a nonzero minimum.
    /// @param tokenId Locked LP NFT id.
    /// @param minQuoteOut Minimum quote amount for the token-side fee swap. If the swap fails, the call reverts.
    /// @return routedOkb Native OKB routed to FeeRouter. Always 0 for tokens quoted in an ERC-20.
    /// @dev Reverts if the id is not locked here, if the caller is not allowed, if there is nothing to collect,
    ///      if no TWAP is available and a non-owner passes a nonzero minimum, or if the swap fails or returns less than
    ///      the minimum.
    function collectFees(uint256 tokenId, uint256 minQuoteOut) external returns (uint256 routedOkb);

    /// @notice Swaps part or all of a token's parked token-side fees into the quote asset and routes the result
    ///         to FeeRouter.
    /// @dev The owner or the token's creator can call. For dividend tokens, the token's dividend pool can also call.
    ///      For other tokens, the token's fee recipient can also call. If no TWAP is available, only the owner.
    ///      When a TWAP is available, only the part that fits within the 5% TWAP price limit is swapped, and the
    ///      rest stays parked. On dividend tokens, the dividend share of the proceeds is reported to the dividend
    ///      pool so it streams out over time.
    /// @param token Launch token whose parked fees are swapped.
    /// @param amountIn Maximum amount of parked token fees to swap, at most `pendingTokenFees(token)`. Less may be sold.
    /// @param minQuoteOut Minimum quote amount accepted. Must be nonzero. The TWAP floor still applies when higher.
    /// @return quoteOut Quote amount routed to FeeRouter.
    /// @dev Reverts if the token has no locked position, if the caller is not allowed, if nothing is parked, if
    ///      `amountIn` is zero or above the parked amount, if `minQuoteOut` is zero, if no TWAP is available and
    ///      the caller is not the owner, or if the swap returns less than the minimum.
    function swapPendingTokenFees(address token, uint256 amountIn, uint256 minQuoteOut)
        external
        returns (uint256 quoteOut);

    /// @notice Accepts an LP NFT only when the position manager sends it on behalf of the wired factory.
    /// @dev Called by the Uniswap V3 position manager during a safe transfer.
    /// @param operator Address that started the transfer. Must be the factory.
    /// @param from Previous owner. Must be the factory or zero (mint).
    /// @param tokenId LP NFT id. Not checked here; `lockPosition` checks the position.
    /// @param data Extra data. Ignored.
    /// @return The ERC-721 receiver selector.
    /// @dev Reverts if the caller is not the position manager, the factory is not set, or the operator or
    ///      previous owner is not the factory.
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data)
        external
        view
        returns (bytes4);
}
