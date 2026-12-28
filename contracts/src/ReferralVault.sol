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

    address public constant NATIVE_ASSET = address(0);
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant MAX_REFERRAL_BPS = 2_500;
    uint256 public constant DEFAULT_REFERRAL_BPS = 2_000;

    uint256 public referralBps;

    mapping(address => bool) public authorizedRouters;
    mapping(address => address) public referrerOf;
    mapping(address => uint256) public referralCount;
    mapping(address => mapping(address => uint256)) public claimable;
    mapping(address => uint256) public totalClaimable;
    mapping(address => mapping(address => uint256)) public totalEarned;
    mapping(address => mapping(address => uint256)) public totalClaimed;

    constructor(address initialOwner, uint256 initialReferralBps) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        if (initialReferralBps > MAX_REFERRAL_BPS) {
            revert ReferralBpsExceedsMax(initialReferralBps, MAX_REFERRAL_BPS);
        }
        referralBps = initialReferralBps;
        emit ReferralBpsUpdated(0, initialReferralBps);
    }

    receive() external payable {
        revert DirectNativeTransferDisabled();
    }

    /// @inheritdoc IReferralVault
    function quoteReferralShare(uint256 totalFeeAmount) public view returns (uint256) {
        return (totalFeeAmount * referralBps) / BPS_DENOMINATOR;
    }

    /// @inheritdoc IReferralVault
    function claimableNative(address referrer) external view returns (uint256) {
        return claimable[referrer][NATIVE_ASSET];
    }

    /// @inheritdoc IReferralVault
    function bindReferrer(address referrer) external {
        _bind(msg.sender, referrer);
    }

    /// @inheritdoc IReferralVault
    function recordReferral(address trader, address referrer) external {
        if (!authorizedRouters[msg.sender]) revert UnauthorizedRouter(msg.sender);
        _bind(trader, referrer);
    }

    /// @inheritdoc IReferralVault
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

    /// @inheritdoc IReferralVault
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

    /// @inheritdoc IReferralVault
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

    /// @inheritdoc IReferralVault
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

    /// @inheritdoc IReferralVault
    function setReferralBps(uint256 newReferralBps) external onlyOwner {
        if (newReferralBps > MAX_REFERRAL_BPS) {
            revert ReferralBpsExceedsMax(newReferralBps, MAX_REFERRAL_BPS);
        }
        uint256 oldBps = referralBps;
        referralBps = newReferralBps;
        emit ReferralBpsUpdated(oldBps, newReferralBps);
    }

    /// @inheritdoc IReferralVault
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
