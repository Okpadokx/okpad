// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IFeeRouter
/// @notice External surface of the deployed OKPad V1 FeeRouter on X Layer Mainnet (196).
/// @dev `routeFee`, `routeFeeToken`, `mainToken`, `mainTokenLocked`, and `platformTreasury`
///      are the calls used by LpLocker, TaxRouter, and DirectLaunchFactory.
interface IFeeRouter {
    function routeFee(address token, address feeRecipient) external payable;

    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external;

    function mainToken() external view returns (address);

    function mainTokenLocked() external view returns (bool);

    function platformTreasury() external view returns (address);

    function v3Factory() external view returns (address);

    function CREATOR_BPS() external view returns (uint256);

    function TREASURY_BPS() external view returns (uint256);

    function BUYBACK_BPS() external view returns (uint256);

    function BPS_DENOMINATOR() external view returns (uint256);

    function factory() external view returns (address);

    function locker() external view returns (address);

    function taxRouter() external view returns (address);

    function wiringLocked() external view returns (bool);

    function taxRouterLocked() external view returns (bool);

    function creatorFees(address recipient) external view returns (uint256);

    function treasuryFees() external view returns (uint256);

    function creatorFeesQuote(address recipient, address quote) external view returns (uint256);

    function treasuryFeesQuote(address quote) external view returns (uint256);

    function pendingBuybackOKB() external view returns (uint256);

    function pendingBuybackQuote(address quote) external view returns (uint256);

    function totalFeesCollected() external view returns (uint256);

    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare);

    function claimCreatorFees() external;

    function claimCreatorFeesQuote(address quote) external;

    function claimTreasuryFees() external;

    function claimTreasuryFeesQuote(address quote) external;

    function setWiring(address factory_, address locker_) external;

    function setTaxRouter(address taxRouter_) external;

    function setAndLockMainToken(address mainToken_) external;

    function buybackExecutor() external view returns (address);

    function setBuybackExecutor(address executor_) external;

    function executeBuybackAndBurn(uint256 amountIn, uint256 minTokensOut) external returns (uint256 tokensBurned);

    function executeBuybackAndBurnQuote(address quote, uint256 amountIn, bytes calldata path, uint256 minWokbOut, uint256 minTokensOut) external returns (uint256 tokensBurned);
}
