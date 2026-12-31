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

    /// @notice Key used for native OKB balances in place of a token address.
    /// @dev Anyone can call. Never reverts.
    function NATIVE_ASSET() external view returns (address);
    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    function BPS_DENOMINATOR() external view returns (uint256);
    /// @notice Highest referral share the owner can set, 2,500 bps (25%).
    /// @dev Anyone can call. Never reverts.
    function MAX_REFERRAL_BPS() external view returns (uint256);
    /// @notice Suggested referral share, 2,000 bps (20%). The contract does not apply it automatically.
    /// @dev Anyone can call. Never reverts.
    function DEFAULT_REFERRAL_BPS() external view returns (uint256);

    /// @notice Current referral share of a referred trader's fee, in basis points.
    /// @dev Anyone can call. Never reverts.
    function referralBps() external view returns (uint256);
    /// @notice Whether a router is allowed to call `recordReferral`.
    /// @dev Anyone can call. Never reverts.
    /// @param router Router address to check.
    /// @return True if the router is authorized.
    function authorizedRouters(address router) external view returns (bool);
    /// @notice Referrer bound to a trader, or zero if none is bound.
    /// @dev Anyone can call. Never reverts.
    /// @param trader Trader address to look up.
    /// @return Referrer address, or zero.
    function referrerOf(address trader) external view returns (address);
    /// @notice Number of traders bound to a referrer.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address to look up.
    /// @return Number of referred traders.
    function referralCount(address referrer) external view returns (uint256);
    /// @notice Amount a referrer can currently claim in a token. Use `NATIVE_ASSET` for native OKB.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address.
    /// @param token Reward token, or `NATIVE_ASSET` for native OKB.
    /// @return Claimable amount.
    function claimable(address referrer, address token) external view returns (uint256);
    /// @notice Native OKB a referrer can currently claim.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address.
    /// @return Claimable native OKB.
    function claimableNative(address referrer) external view returns (uint256);
    /// @notice Total unclaimed amount owed to all referrers in a token. Use `NATIVE_ASSET` for native OKB.
    /// @dev Anyone can call. Never reverts.
    /// @param token Reward token, or `NATIVE_ASSET` for native OKB.
    /// @return Total claimable amount.
    function totalClaimable(address token) external view returns (uint256);
    /// @notice Total amount ever accrued to a referrer in a token, claimed or not.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address.
    /// @param token Reward token, or `NATIVE_ASSET` for native OKB.
    /// @return Total earned amount.
    function totalEarned(address referrer, address token) external view returns (uint256);
    /// @notice Total amount a referrer has claimed in a token.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address.
    /// @param token Reward token, or `NATIVE_ASSET` for native OKB.
    /// @return Total claimed amount.
    function totalClaimed(address referrer, address token) external view returns (uint256);

    /// @notice Referral share of a fee amount at the current `referralBps`, rounded down.
    /// @dev Anyone can call. Never reverts.
    /// @param totalFeeAmount Fee amount to split.
    /// @return Referral share of `totalFeeAmount`.
    function quoteReferralShare(uint256 totalFeeAmount) external view returns (uint256);

    /// @notice Binds the caller to `referrer`. A trader can be bound only once, and the binding cannot change.
    /// @dev Any trader can call for themselves.
    /// @param referrer Address that will earn the referral share of the caller's fees.
    /// @dev Reverts with `ZeroAddress` if `referrer` is zero, `SelfReferral` if `referrer` is the caller,
    ///      `ReferrerAlreadyBound` if the caller already has a referrer, and `CircularReferral` if `referrer`
    ///      is already referred by the caller.
    function bindReferrer(address referrer) external;
    /// @notice Binds `trader` to `referrer` on the trader's behalf. A trader can be bound only once.
    /// @dev Only routers authorized by the owner can call.
    /// @param trader Trader to bind.
    /// @param referrer Address that will earn the referral share of the trader's fees.
    /// @dev Reverts with `UnauthorizedRouter` if the caller is not an authorized router, `ZeroAddress` if
    ///      `trader` or `referrer` is zero, `SelfReferral` if they are the same address, `ReferrerAlreadyBound`
    ///      if the trader already has a referrer, and `CircularReferral` if `referrer` is already referred by `trader`.
    function recordReferral(address trader, address referrer) external;

    /// @notice Pulls the referral share of an ERC-20 fee from the caller and credits it to the trader's referrer.
    /// @dev Anyone can call. Returns 0 without moving tokens if the fee is 0, the trader has no referrer, the
    ///      share rounds to 0, or the token delivered nothing.
    /// @param trader Trader whose referrer is credited.
    /// @param token ERC-20 fee token. Must not be `NATIVE_ASSET`.
    /// @param totalFeeAmount Full fee amount the share is calculated from.
    /// @return accrued Amount actually received and credited.
    /// @dev Reverts with `InvalidToken` if `token` is `NATIVE_ASSET`, and `ZeroAddress` if `trader` is zero.
    ///      Also reverts if the token transfer from the caller fails.
    function accrueFee(address trader, address token, uint256 totalFeeAmount) external returns (uint256 accrued);
    /// @notice Credits the attached native OKB to the trader's referrer.
    /// @dev Anyone can call with OKB.
    /// @param trader Trader whose referrer is credited.
    /// @return accrued Amount of native OKB credited, equal to `msg.value`.
    /// @dev Reverts with `ZeroAddress` if `trader` is zero, `ZeroAmount` if no OKB is sent, and
    ///      `NoReferrerBound` if the trader has no referrer.
    function accrueNativeFee(address trader) external payable returns (uint256 accrued);

    /// @notice Pays the caller all of their claimable balance in an ERC-20 token.
    /// @dev Any referrer can call for their own balance.
    /// @param token ERC-20 token to claim. Must not be `NATIVE_ASSET`.
    /// @return amount Amount paid to the caller.
    /// @dev Reverts with `InvalidToken` if `token` is `NATIVE_ASSET`, and `NothingToClaim` if the caller has
    ///      nothing claimable. Also reverts if the token transfer fails.
    function claim(address token) external returns (uint256 amount);
    /// @notice Pays the caller all of their claimable native OKB.
    /// @dev Any referrer can call for their own balance.
    /// @return amount Amount of native OKB paid to the caller.
    /// @dev Reverts with `NothingToClaim` if the caller has nothing claimable, and `NativeTransferFailed` if
    ///      the OKB transfer to the caller fails.
    function claimNative() external returns (uint256 amount);

    /// @notice Sets the referral share of fees, in basis points.
    /// @dev Only the owner can call.
    /// @param newReferralBps New referral share, at most `MAX_REFERRAL_BPS`.
    /// @dev Reverts if the caller is not the owner, and `ReferralBpsExceedsMax` if `newReferralBps` is above
    ///      `MAX_REFERRAL_BPS`.
    function setReferralBps(uint256 newReferralBps) external;
    /// @notice Allows or blocks a router from calling `recordReferral`.
    /// @dev Only the owner can call.
    /// @param router Router address.
    /// @param authorized True to authorize, false to revoke.
    /// @dev Reverts if the caller is not the owner, and `ZeroAddress` if `router` is zero.
    function setAuthorizedRouter(address router, bool authorized) external;
}
