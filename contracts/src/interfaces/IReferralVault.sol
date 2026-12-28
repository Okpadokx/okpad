// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IReferralVault
/// @notice Interface for OKPad's pull-based referral registry and fee-sharing vault.
interface IReferralVault {
    event ReferrerBound(address indexed trader, address indexed referrer);
    event ReferralFeeAccrued(
        address indexed referrer,
        address indexed trader,
        address indexed token,
        uint256 amount
    );
    event ReferralClaimed(address indexed referrer, address indexed token, uint256 amount);
    event ReferralBpsUpdated(uint256 oldBps, uint256 newBps);
    event AuthorizedRouterUpdated(address indexed router, bool authorized);

    error ZeroAddress();
    error ZeroAmount();
    error SelfReferral();
    error ReferrerAlreadyBound(address trader, address existingReferrer);
    error CircularReferral(address trader, address referrer);
    error ReferralBpsExceedsMax(uint256 requestedBps, uint256 maxBps);
    error UnauthorizedRouter(address caller);
    error NoReferrerBound(address trader);
    error InvalidToken();
    error NothingToClaim();
    error NativeTransferFailed();
    error DirectNativeTransferDisabled();

    function NATIVE_ASSET() external view returns (address);
    function BPS_DENOMINATOR() external view returns (uint256);
    function MAX_REFERRAL_BPS() external view returns (uint256);
    function DEFAULT_REFERRAL_BPS() external view returns (uint256);

    function referralBps() external view returns (uint256);
    function authorizedRouters(address router) external view returns (bool);
    function referrerOf(address trader) external view returns (address);
    function referralCount(address referrer) external view returns (uint256);
    function claimable(address referrer, address token) external view returns (uint256);
    function claimableNative(address referrer) external view returns (uint256);
    function totalClaimable(address token) external view returns (uint256);
    function totalEarned(address referrer, address token) external view returns (uint256);
    function totalClaimed(address referrer, address token) external view returns (uint256);

    function quoteReferralShare(uint256 totalFeeAmount) external view returns (uint256);

    function bindReferrer(address referrer) external;
    function recordReferral(address trader, address referrer) external;

    function accrueFee(address trader, address token, uint256 totalFeeAmount) external returns (uint256 accrued);
    function accrueNativeFee(address trader) external payable returns (uint256 accrued);

    function claim(address token) external returns (uint256 amount);
    function claimNative() external returns (uint256 amount);

    function setReferralBps(uint256 newReferralBps) external;
    function setAuthorizedRouter(address router, bool authorized) external;
}
