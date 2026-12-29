// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IReferralVault} from "./interfaces/IReferralVault.sol";

/// @title ReferralVault
/// @notice Pull-based referral registry and fee-sharing vault for OKPad V1 add-on routers and V2 hooks.
/// @dev Security invariants:
///      - First-touch immutable referrer binding per trader (no re-binding / hijacking).
///      - Zero self-referrals, zero-address referrers, and 2-hop circular referral loops.
///      - Hard-capped MAX_REFERRAL_BPS = 2500 (25%).
///      - Pull-based claims with ReentrancyGuard + strict CEI pattern.
///      - Solvency invariant: totalClaimable[token] <= IERC20(token).balanceOf(address(this))
///        and totalClaimable[NATIVE_ASSET] <= address(this).balance.
///      - No owner withdrawal or sweep function exists; user balances cannot be drained by admin.
contract ReferralVault is Ownable2Step, ReentrancyGuard, IReferralVault {
    using SafeERC20 for IERC20;

    /// @notice Key used for native OKB balances in place of a token address.
    /// @dev Anyone can call. Never reverts.
    address public constant NATIVE_ASSET = address(0);
    /// @notice Denominator for basis-point values (100% = 10,000).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant BPS_DENOMINATOR = 10_000;
    /// @notice Highest referral share the owner can set, 2,500 bps (25%).
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_REFERRAL_BPS = 2_500;
    /// @notice Suggested referral share, 2,000 bps (20%). The contract does not apply it automatically.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant DEFAULT_REFERRAL_BPS = 2_000;

    /// @notice Current referral share of a referred trader's fee, in basis points.
    /// @dev Anyone can call. Never reverts.
    uint256 public referralBps;

    /// @notice Whether a router is allowed to call `recordReferral`.
    /// @dev Anyone can call. Never reverts.
    mapping(address => bool) public authorizedRouters;
    /// @notice Referrer bound to a trader, or zero if none is bound.
    /// @dev Anyone can call. Never reverts.
    mapping(address => address) public referrerOf;
    /// @notice Number of traders bound to a referrer.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public referralCount;
    /// @notice Amount a referrer can currently claim in a token. Use `NATIVE_ASSET` for native OKB.
    /// @dev Anyone can call. Never reverts.
    mapping(address => mapping(address => uint256)) public claimable;
    /// @notice Total unclaimed amount owed to all referrers in a token. Use `NATIVE_ASSET` for native OKB.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public totalClaimable;
    /// @notice Total amount ever accrued to a referrer in a token, claimed or not.
    /// @dev Anyone can call. Never reverts.
    mapping(address => mapping(address => uint256)) public totalEarned;
    /// @notice Total amount a referrer has claimed in a token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => mapping(address => uint256)) public totalClaimed;

    /// @notice Sets initialOwner as owner and stores the initial referral share in basis points.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with OwnableInvalidOwner if initialOwner is zero, or ReferralBpsExceedsMax if initialReferralBps
    ///      exceeds MAX_REFERRAL_BPS.
    constructor(address initialOwner, uint256 initialReferralBps) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        if (initialReferralBps > MAX_REFERRAL_BPS) {
            revert ReferralBpsExceedsMax(initialReferralBps, MAX_REFERRAL_BPS);
        }
        referralBps = initialReferralBps;
        emit ReferralBpsUpdated(0, initialReferralBps);
    }

    /// @notice Rejects plain OKB transfers. Native rewards must arrive through `accrueNativeFee`.
    /// @dev Anyone can call, and it always reverts.
    /// @dev Always reverts with `DirectNativeTransferDisabled`.
    receive() external payable {
        revert DirectNativeTransferDisabled();
    }

    /// @notice Referral share of a fee amount at the current `referralBps`, rounded down.
    /// @dev Anyone can call. Never reverts.
    /// @param totalFeeAmount Fee amount to split.
    /// @return Referral share of `totalFeeAmount`.
    function quoteReferralShare(uint256 totalFeeAmount) public view returns (uint256) {
        return (totalFeeAmount * referralBps) / BPS_DENOMINATOR;
    }

    /// @notice Native OKB a referrer can currently claim.
    /// @dev Anyone can call. Never reverts.
    /// @param referrer Referrer address.
    /// @return Claimable native OKB.
    function claimableNative(address referrer) external view returns (uint256) {
        return claimable[referrer][NATIVE_ASSET];
    }

    /// @notice Binds the caller to `referrer`. A trader can be bound only once, and the binding cannot change.
    /// @dev Any trader can call for themselves.
    /// @param referrer Address that will earn the referral share of the caller's fees.
    /// @dev Reverts with `ZeroAddress` if `referrer` is zero, `SelfReferral` if `referrer` is the caller,
    ///      `ReferrerAlreadyBound` if the caller already has a referrer, and `CircularReferral` if `referrer`
    ///      is already referred by the caller.
    function bindReferrer(address referrer) external {
        _bind(msg.sender, referrer);
    }

    /// @notice Binds `trader` to `referrer` on the trader's behalf. A trader can be bound only once.
    /// @dev Only routers authorized by the owner can call.
    /// @param trader Trader to bind.
    /// @param referrer Address that will earn the referral share of the trader's fees.
    /// @dev Reverts with `UnauthorizedRouter` if the caller is not an authorized router, `ZeroAddress` if
    ///      `trader` or `referrer` is zero, `SelfReferral` if they are the same address, `ReferrerAlreadyBound`
    ///      if the trader already has a referrer, and `CircularReferral` if `referrer` is already referred by `trader`.
    function recordReferral(address trader, address referrer) external {
        if (!authorizedRouters[msg.sender]) revert UnauthorizedRouter(msg.sender);
        _bind(trader, referrer);
    }

    /// @notice Pulls the referral share of an ERC-20 fee from the caller and credits it to the trader's referrer.
    /// @dev Anyone can call. Returns 0 without moving tokens if the fee is 0, the trader has no referrer, the
    ///      share rounds to 0, or the token delivered nothing.
    /// @param trader Trader whose referrer is credited.
    /// @param token ERC-20 fee token. Must not be `NATIVE_ASSET`.
    /// @param totalFeeAmount Full fee amount the share is calculated from.
    /// @return accrued Amount actually received and credited.
    /// @dev Reverts with `InvalidToken` if `token` is `NATIVE_ASSET`, and `ZeroAddress` if `trader` is zero.
    ///      Also reverts if the token transfer from the caller fails.
    function accrueFee(address trader, address token, uint256 totalFeeAmount)
        external
        nonReentrant
        returns (uint256 accrued)
    {
        if (token == NATIVE_ASSET) revert InvalidToken();
        if (trader == address(0)) revert ZeroAddress();
        if (totalFeeAmount == 0) return 0;

        address referrer = referrerOf[trader];
        if (referrer == address(0)) return 0;

        uint256 share = quoteReferralShare(totalFeeAmount);
        if (share == 0) return 0;

        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), share);
        uint256 balanceAfter = IERC20(token).balanceOf(address(this));
        if (balanceAfter <= balanceBefore) return 0;

        accrued = balanceAfter - balanceBefore;
        claimable[referrer][token] += accrued;
        totalClaimable[token] += accrued;
        totalEarned[referrer][token] += accrued;

        emit ReferralFeeAccrued(referrer, trader, token, accrued);
    }

    /// @notice Credits the attached native OKB to the trader's referrer.
    /// @dev Anyone can call with OKB.
    /// @param trader Trader whose referrer is credited.
    /// @return accrued Amount of native OKB credited, equal to `msg.value`.
    /// @dev Reverts with `ZeroAddress` if `trader` is zero, `ZeroAmount` if no OKB is sent, and
    ///      `NoReferrerBound` if the trader has no referrer.
    function accrueNativeFee(address trader) external payable nonReentrant returns (uint256 accrued) {
        if (trader == address(0)) revert ZeroAddress();
        if (msg.value == 0) revert ZeroAmount();

        address referrer = referrerOf[trader];
        if (referrer == address(0)) revert NoReferrerBound(trader);

        accrued = msg.value;
        claimable[referrer][NATIVE_ASSET] += accrued;
        totalClaimable[NATIVE_ASSET] += accrued;
        totalEarned[referrer][NATIVE_ASSET] += accrued;

        emit ReferralFeeAccrued(referrer, trader, NATIVE_ASSET, accrued);
    }

    /// @notice Pays the caller all of their claimable balance in an ERC-20 token.
    /// @dev Any referrer can call for their own balance.
    /// @param token ERC-20 token to claim. Must not be `NATIVE_ASSET`.
    /// @return amount Amount paid to the caller.
    /// @dev Reverts with `InvalidToken` if `token` is `NATIVE_ASSET`, and `NothingToClaim` if the caller has
    ///      nothing claimable. Also reverts if the token transfer fails.
    function claim(address token) external nonReentrant returns (uint256 amount) {
        if (token == NATIVE_ASSET) revert InvalidToken();

        amount = claimable[msg.sender][token];
        if (amount == 0) revert NothingToClaim();

        // CEI: update state before external token transfer
        claimable[msg.sender][token] = 0;
        totalClaimable[token] -= amount;
        totalClaimed[msg.sender][token] += amount;

        emit ReferralClaimed(msg.sender, token, amount);

        IERC20(token).safeTransfer(msg.sender, amount);
    }

    /// @notice Pays the caller all of their claimable native OKB.
    /// @dev Any referrer can call for their own balance.
    /// @return amount Amount of native OKB paid to the caller.
    /// @dev Reverts with `NothingToClaim` if the caller has nothing claimable, and `NativeTransferFailed` if
    ///      the OKB transfer to the caller fails.
    function claimNative() external nonReentrant returns (uint256 amount) {
        amount = claimable[msg.sender][NATIVE_ASSET];
        if (amount == 0) revert NothingToClaim();

        // CEI: update state before external native call
        claimable[msg.sender][NATIVE_ASSET] = 0;
        totalClaimable[NATIVE_ASSET] -= amount;
        totalClaimed[msg.sender][NATIVE_ASSET] += amount;

        emit ReferralClaimed(msg.sender, NATIVE_ASSET, amount);

        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
    }

    /// @notice Sets the referral share of fees, in basis points.
    /// @dev Only the owner can call.
    /// @param newReferralBps New referral share, at most `MAX_REFERRAL_BPS`.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, and
    ///      `ReferralBpsExceedsMax` if `newReferralBps` is above `MAX_REFERRAL_BPS`.
    function setReferralBps(uint256 newReferralBps) external onlyOwner {
        if (newReferralBps > MAX_REFERRAL_BPS) {
            revert ReferralBpsExceedsMax(newReferralBps, MAX_REFERRAL_BPS);
        }
        uint256 oldBps = referralBps;
        referralBps = newReferralBps;
        emit ReferralBpsUpdated(oldBps, newReferralBps);
    }

    /// @notice Allows or blocks a router from calling `recordReferral`.
    /// @dev Only the owner can call.
    /// @param router Router address.
    /// @param authorized True to authorize, false to revoke.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, and `ZeroAddress` if
    ///      `router` is zero.
    function setAuthorizedRouter(address router, bool authorized) external onlyOwner {
        if (router == address(0)) revert ZeroAddress();
        authorizedRouters[router] = authorized;
        emit AuthorizedRouterUpdated(router, authorized);
    }

    function _bind(address trader, address referrer) internal {
        if (trader == address(0) || referrer == address(0)) revert ZeroAddress();
        if (referrer == trader) revert SelfReferral();

        address existing = referrerOf[trader];
        if (existing != address(0)) revert ReferrerAlreadyBound(trader, existing);

        if (referrerOf[referrer] == trader) revert CircularReferral(trader, referrer);

        referrerOf[trader] = referrer;
        referralCount[referrer] += 1;

        emit ReferrerBound(trader, referrer);
    }
}
