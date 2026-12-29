// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";

/// @title HolderDividendPool
/// @notice Per-token staked dividend vault for OKPad launches.
/// @dev Deployed as an EIP-1167 minimal proxy via CREATE2 by HolderDividendFactory so its address is
///      deterministic before DirectLaunchFactory.launch() is called. When set as a token's feeRecipient,
///      100% of the launch's 70% creator fee share flows into this pool and is claimable pro-rata by stakers
///      in O(1) gas. Supports both native OKB (address(0)) and ERC-20 quote assets.
///      Flash-loan sniping is blocked by auto-syncing accrued fees prior to staking and enforcing a
///      same-block unstake guard (unstake requires block.number > lastStakeBlock[user]).
contract HolderDividendPool is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant NATIVE_ASSET = address(0);
    uint256 public constant ACC_PRECISION = 1e27;
    uint256 public constant MAX_REWARD_ASSETS = 8;

    struct AssetState {
        uint256 accRewardPerShare;
        uint256 undistributed;
        uint256 totalReceived;
        uint256 totalClaimed;
        uint256 accountedBalance;
    }

    bool private _initialized;
    address public launchToken;
    IFeeRouter public feeRouter;
    IDirectLaunchFactory public launchFactory;
    address public dividendFactory;

    uint256 public totalStaked;
    mapping(address => uint256) public stakedBalance;
    mapping(address => uint256) public lastStakeBlock;

    address[] private _rewardAssets;
    mapping(address => bool) public isTrackedAsset;
    mapping(address => AssetState) private _assets;

    mapping(address => mapping(address => uint256)) public userRewardPerSharePaid;
    mapping(address => mapping(address => uint256)) public accruedRewards;

    error AlreadyInitialized();
    error ZeroAddress();
    error ZeroAmount();
    error SameBlockUnstake();
    error InsufficientStake();
    error NothingToClaim();
    error InvalidAsset();
    error UnsupportedRewardAsset();
    error TooManyRewardAssets();
    error TransferFailed();

    event Staked(address indexed user, uint256 amount);
    event Unstaked(address indexed user, uint256 amount);
    event RewardsSynced(address indexed asset, uint256 newlyArrived, uint256 distributed, uint256 undistributed);
    event RewardsClaimed(address indexed user, address indexed asset, uint256 amount);
    event RewardAssetTracked(address indexed asset);

    constructor() {
        _initialized = true;
    }

    receive() external payable {}

    /// @notice One-time initializer invoked by HolderDividendFactory upon clone deployment.
    function initialize(address launchToken_, address feeRouter_, address launchFactory_) external {
        if (_initialized) revert AlreadyInitialized();
        if (launchToken_ == address(0) || feeRouter_ == address(0) || launchFactory_ == address(0)) {
            revert ZeroAddress();
        }

        _initialized = true;
        launchToken = launchToken_;
        feeRouter = IFeeRouter(feeRouter_);
        launchFactory = IDirectLaunchFactory(launchFactory_);
        dividendFactory = msg.sender;

        _trackAsset(NATIVE_ASSET);

        // Auto-track the token's ERC-20 quote if already registered on DirectLaunchFactory.
        try launchFactory.quoteOf(launchToken_) returns (address quote) {
            if (quote != address(0) && quote != launchToken_) {
                address wokbAddr = _tryGetWokb();
                if (quote != wokbAddr) {
                    _trackAsset(quote);
                }
            }
        } catch {}
    }

    /// @notice Stake launch tokens to earn 100% of the launch's creator fee share as dividends.
    /// @dev Syncs pending FeeRouter rewards BEFORE updating stake so incoming stakers cannot capture
    ///      already-accrued fees.
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();

        _syncAll();
        _checkpointAll(msg.sender);

        uint256 balBefore = IERC20(launchToken).balanceOf(address(this));
        IERC20(launchToken).safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = IERC20(launchToken).balanceOf(address(this)) - balBefore;
        if (received == 0) revert ZeroAmount();

        stakedBalance[msg.sender] += received;
        totalStaked += received;
        lastStakeBlock[msg.sender] = block.number;

        emit Staked(msg.sender, received);
    }

    /// @notice Unstake launch tokens. Preserves all accrued rewards for later claiming.
    /// @dev Reverts if called in the same block as the user's most recent stake() to block flash-loan attacks.
    function unstake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (block.number <= lastStakeBlock[msg.sender]) revert SameBlockUnstake();
        if (stakedBalance[msg.sender] < amount) revert InsufficientStake();

        _syncAll();
        _checkpointAll(msg.sender);

        stakedBalance[msg.sender] -= amount;
        totalStaked -= amount;

        IERC20(launchToken).safeTransfer(msg.sender, amount);

        emit Unstaked(msg.sender, amount);
    }

    /// @notice Permissionlessly pull accrued native OKB creator fees from FeeRouter and distribute to stakers.
    function syncRewards() external nonReentrant returns (uint256 distributed) {
        return _syncNative();
    }

    /// @notice Permissionlessly pull accrued ERC-20 quote creator fees from FeeRouter and distribute to stakers.
    function syncRewardsToken(address asset) external nonReentrant returns (uint256 distributed) {
        if (asset == address(0) || asset == launchToken) revert InvalidAsset();
        _ensureTrackedQuote(asset);
        return _syncToken(asset);
    }

    /// @notice Claim all pending native OKB dividends for msg.sender.
    function claim() external nonReentrant returns (uint256 amount) {
        _syncNative();
        amount = _claimAsset(msg.sender, NATIVE_ASSET);
        if (amount == 0) revert NothingToClaim();
    }

    /// @notice Claim all pending ERC-20 quote dividends for msg.sender.
    function claimToken(address asset) external nonReentrant returns (uint256 amount) {
        if (asset == address(0) || asset == launchToken) revert InvalidAsset();
        _ensureTrackedQuote(asset);
        _syncToken(asset);
        amount = _claimAsset(msg.sender, asset);
        if (amount == 0) revert NothingToClaim();
    }

    /// @notice Claim all pending dividends across every tracked reward asset (OKB + quote ERC-20).
    function claimAll() external nonReentrant returns (uint256 assetsClaimed) {
        _syncAll();
        uint256 len = _rewardAssets.length;
        for (uint256 i = 0; i < len; i++) {
            uint256 paid = _claimAsset(msg.sender, _rewardAssets[i]);
            if (paid > 0) {
                assetsClaimed += 1;
            }
        }
        if (assetsClaimed == 0) revert NothingToClaim();
    }

    /// @notice Returns currently accounted claimable native OKB dividends for a user.
    function pendingRewards(address user) external view returns (uint256) {
        return _pendingAccounted(user, NATIVE_ASSET);
    }

    /// @notice Returns currently accounted claimable dividends for a user in a specific asset.
    function pendingRewardsToken(address user, address asset) external view returns (uint256) {
        return _pendingAccounted(user, asset);
    }

    /// @notice Preview claimable dividends for a user including un-synced FeeRouter fees and undistributed balance.
    function previewPendingRewards(address user, address asset) external view returns (uint256) {
        uint256 base = _pendingAccounted(user, asset);
        uint256 userStake = stakedBalance[user];
        if (userStake == 0 || totalStaked == 0) return base;

        AssetState storage s = _assets[asset];
        uint256 unAccounted;
        if (asset == NATIVE_ASSET) {
            uint256 routerPending = feeRouter.creatorFees(address(this));
            uint256 balanceNow = address(this).balance;
            uint256 directArrived = balanceNow > s.accountedBalance ? balanceNow - s.accountedBalance : 0;
            unAccounted = routerPending + directArrived;
        } else {
            uint256 routerPending = feeRouter.creatorFeesQuote(address(this), asset);
            uint256 balanceNow = IERC20(asset).balanceOf(address(this));
            uint256 directArrived = balanceNow > s.accountedBalance ? balanceNow - s.accountedBalance : 0;
            unAccounted = routerPending + directArrived;
        }

        uint256 pool = unAccounted + s.undistributed;
        if (pool == 0) return base;

        uint256 extraPerShare = Math.mulDiv(pool, ACC_PRECISION, totalStaked);
        return base + Math.mulDiv(userStake, extraPerShare, ACC_PRECISION);
    }

    /// @notice List all tracked reward assets (index 0 is always address(0) for native OKB).
    function rewardAssets() external view returns (address[] memory) {
        return _rewardAssets;
    }

    /// @notice Read accounting state for a reward asset.
    function assetState(address asset)
        external
        view
        returns (
            uint256 accRewardPerShare,
            uint256 undistributed,
            uint256 totalReceived,
            uint256 totalClaimed,
            uint256 accountedBalance
        )
    {
        AssetState storage s = _assets[asset];
        return (s.accRewardPerShare, s.undistributed, s.totalReceived, s.totalClaimed, s.accountedBalance);
    }

    function _syncAll() internal {
        _syncNative();
        // Auto-discover the launch token's quote asset if deployed before launch().
        _tryTrackLaunchQuote();
        uint256 len = _rewardAssets.length;
        for (uint256 i = 1; i < len; i++) {
            _syncToken(_rewardAssets[i]);
        }
    }

    function _syncNative() internal returns (uint256 distributed) {
        if (feeRouter.creatorFees(address(this)) > 0) {
            feeRouter.claimCreatorFees();
        }
        AssetState storage s = _assets[NATIVE_ASSET];
        uint256 bal = address(this).balance;
        uint256 newlyArrived = bal > s.accountedBalance ? bal - s.accountedBalance : 0;
        if (newlyArrived == 0 && (s.undistributed == 0 || totalStaked == 0)) {
            return 0;
        }
        distributed = _distribute(NATIVE_ASSET, newlyArrived);
        emit RewardsSynced(NATIVE_ASSET, newlyArrived, distributed, s.undistributed);
    }

    function _syncToken(address asset) internal returns (uint256 distributed) {
        if (feeRouter.creatorFeesQuote(address(this), asset) > 0) {
            feeRouter.claimCreatorFeesQuote(asset);
        }
        AssetState storage s = _assets[asset];
        uint256 bal = IERC20(asset).balanceOf(address(this));
        uint256 newlyArrived = bal > s.accountedBalance ? bal - s.accountedBalance : 0;
        if (newlyArrived == 0 && (s.undistributed == 0 || totalStaked == 0)) {
            return 0;
        }
        distributed = _distribute(asset, newlyArrived);
        emit RewardsSynced(asset, newlyArrived, distributed, s.undistributed);
    }

    function _distribute(address asset, uint256 newlyArrived) internal returns (uint256 distributed) {
        AssetState storage s = _assets[asset];
        if (newlyArrived > 0) {
            s.totalReceived += newlyArrived;
            s.accountedBalance += newlyArrived;
        }

        uint256 pool = newlyArrived + s.undistributed;
        if (totalStaked == 0 || pool == 0) {
            s.undistributed = pool;
            return 0;
        }

        uint256 perShare = Math.mulDiv(pool, ACC_PRECISION, totalStaked);
        if (perShare == 0) {
            s.undistributed = pool;
            return 0;
        }

        distributed = Math.mulDiv(perShare, totalStaked, ACC_PRECISION, Math.Rounding.Ceil);
        s.accRewardPerShare += perShare;
        s.undistributed = pool - distributed;
    }

    function _checkpointAll(address user) internal {
        uint256 len = _rewardAssets.length;
        for (uint256 i = 0; i < len; i++) {
            _checkpointUser(user, _rewardAssets[i]);
        }
    }

    function _checkpointUser(address user, address asset) internal {
        uint256 staked = stakedBalance[user];
        uint256 acc = _assets[asset].accRewardPerShare;
        if (staked > 0) {
            uint256 delta = acc - userRewardPerSharePaid[user][asset];
            if (delta > 0) {
                accruedRewards[user][asset] += Math.mulDiv(staked, delta, ACC_PRECISION);
            }
        }
        userRewardPerSharePaid[user][asset] = acc;
    }

    function _pendingAccounted(address user, address asset) internal view returns (uint256) {
        uint256 staked = stakedBalance[user];
        uint256 acc = _assets[asset].accRewardPerShare;
        uint256 delta = acc - userRewardPerSharePaid[user][asset];
        uint256 newlyEarned = staked > 0 && delta > 0 ? Math.mulDiv(staked, delta, ACC_PRECISION) : 0;
        return accruedRewards[user][asset] + newlyEarned;
    }

    function _claimAsset(address user, address asset) internal returns (uint256 amount) {
        _checkpointUser(user, asset);
        amount = accruedRewards[user][asset];
        if (amount == 0) return 0;

        accruedRewards[user][asset] = 0;
        AssetState storage s = _assets[asset];
        s.totalClaimed += amount;
        s.accountedBalance -= amount;

        emit RewardsClaimed(user, asset, amount);

        if (asset == NATIVE_ASSET) {
            (bool ok,) = user.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(asset).safeTransfer(user, amount);
        }
    }

    function _ensureTrackedQuote(address asset) internal {
        _tryTrackLaunchQuote();
        if (isTrackedAsset[asset]) return;
        bool isPrimary = _isFactoryQuote(asset);
        bool allowed = isPrimary || feeRouter.creatorFeesQuote(address(this), asset) > 0;
        if (!allowed) revert UnsupportedRewardAsset();
        _trackAssetWithPriority(asset, isPrimary);
    }

    function _tryTrackLaunchQuote() internal {
        try launchFactory.quoteOf(launchToken) returns (address quote) {
            if (quote != address(0) && quote != launchToken && !isTrackedAsset[quote]) {
                address wokbAddr = _tryGetWokb();
                if (quote != wokbAddr && _rewardAssets.length < MAX_REWARD_ASSETS) {
                    _trackAssetWithPriority(quote, true);
                }
            }
        } catch {}
    }

    function _isFactoryQuote(address asset) internal view returns (bool) {
        try launchFactory.quoteOf(launchToken) returns (address quote) {
            return quote == asset && asset != _tryGetWokb();
        } catch {
            return false;
        }
    }

    function _hasPrimaryQuoteTracked() internal view returns (bool) {
        try launchFactory.quoteOf(launchToken) returns (address quote) {
            if (quote == address(0) || quote == launchToken || quote == _tryGetWokb()) {
                return false;
            }
            return isTrackedAsset[quote];
        } catch {
            return false;
        }
    }

    function _tryGetWokb() internal view returns (address) {
        try launchFactory.wokb() returns (address wokbAddr) {
            return wokbAddr;
        } catch {
            return address(0);
        }
    }

    function _trackAsset(address asset) internal {
        _trackAssetWithPriority(asset, asset == NATIVE_ASSET || _isFactoryQuote(asset));
    }

    /// @dev Reserves the final MAX_REWARD_ASSETS slot for the launch token's primary ERC-20 quote
    ///      so secondary quotes cannot crowd out and permanently trap primary quote dividends.
    function _trackAssetWithPriority(address asset, bool isPrimary) internal {
        if (isTrackedAsset[asset]) return;
        uint256 cap = (isPrimary || _hasPrimaryQuoteTracked()) ? MAX_REWARD_ASSETS : MAX_REWARD_ASSETS - 1;
        if (_rewardAssets.length >= cap) revert TooManyRewardAssets();
        isTrackedAsset[asset] = true;
        _rewardAssets.push(asset);
        emit RewardAssetTracked(asset);
    }
}
