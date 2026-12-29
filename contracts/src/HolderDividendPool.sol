// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IHolderDividendPool} from "./interfaces/IHolderDividendPool.sol";
import {IHolderDividendFactory} from "./interfaces/IHolderDividendFactory.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";

interface ILpLockerCollect {
    function collectFeesForToken(address token) external returns (uint256 routedOkb);
}

interface ILaunchFactoryPresets {
    function startingMcForPreset(uint8 preset) external view returns (uint256);
    function startingMcForQuotePreset(address quote, uint8 preset) external view returns (uint256);
}

/// @title HolderDividendPool
/// @notice Automatic, no-staking, time-weighted holder fee-sharing pool deployed as an EIP-1167 clone
///         per LaunchpadToken. Tracks holder weight (balance * seconds held) on-chain via the token's
///         transfer hook with strict O(1) settlement across arbitrary numbers of rounds.
/// @dev Full exits (balance dropping to 0) before a round closes forfeit that round's accumulated weight
///      to remaining holders; partial sells retain accumulated weight. Closing a round via syncRewards()
///      atomically attempts LP fee collection (protected against low-gas OOG griefing) and FeeRouter pull,
///      then credits fees in full immediately.
contract HolderDividendPool is ReentrancyGuardTransient, IHolderDividendPool {
    using SafeERC20 for IERC20;

    // ── Additional Errors & Events ──────────────────────────────────────
    error ExclusionManagementDisabled();
    error PayoutNotExpired();
    error NativeNotAccepted();
    error InsufficientGasForCollection();
    error CollectionFailed();
    error OnlyLpLocker();

    event ExpiredPayoutReclaimed(
        address indexed user,
        address indexed rewardAsset,
        uint256 amount
    );
    event ParkedReleaseQueued(
        uint256 amount,
        uint256 streamedReserve,
        uint64 streamEnd
    );

    // ── Constants ───────────────────────────────────────────────────────
    address public constant NATIVE_ASSET = address(0);
    address public constant BURN_ADDRESS_ONE = address(1);
    address public constant DEAD_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant ACC_PRECISION = 1e36;
    /// @notice Anti-gaming minimum round length (5 minutes = 300s). Exposed as both MIN_ROUND_DURATION and STREAM_DURATION.
    uint256 public constant MIN_ROUND_DURATION = 300;
    uint256 public constant STREAM_DURATION = 300;
    /// @notice Gas cap for native OKB push transfers in batchClaimFor (supports smart wallets/multisigs with cold SSTORE).
    uint256 public constant PUSH_GAS_LIMIT = 100_000;
    /// @notice Gas cap for ERC-20 push transfers in batchClaimFor (supports proxy ERC-20s like USDC).
    uint256 public constant PUSH_ERC20_GAS_LIMIT = 150_000;
    /// @notice Minimum gas required on entry to syncRewards so callers cannot OOG-grief LpLocker.collectFeesForToken.
    /// @dev Forwarded gas is uncapped so real V3 multi-tick fee swaps (~660k-2M+ gas) always succeed; eth_estimateGas
    ///      automatically estimates >= MIN_COLLECT_GAS.
    uint256 public constant MIN_COLLECT_GAS = 1_500_000;
    uint256 public constant EXPIRY_DURATION = 90 days;
    /// @notice Linear streaming duration for released parked token fees so late buyers cannot snipe a backlog.
    uint256 public constant PARKED_STREAM_DURATION = 24 hours;
    /// @notice Divisor applied to launchFactory preset-0 starting MC (~$3,000) to derive per-pool minRoundReward (~$0.55-$0.75).
    uint256 public constant MIN_ROUND_REWARD_DIVISOR = 4_000;
    bytes4 private constant NOTHING_TO_COLLECT_SELECTOR = bytes4(keccak256("NothingToCollect()"));

    // ── Clone Guard ─────────────────────────────────────────────────────
    bool private _initialized;

    // ── Identity ────────────────────────────────────────────────────────
    address public launchToken;
    address public rewardAsset;
    address public v3Pool;
    address public feeRouter;
    address public launchFactory;
    address public dividendFactory;
    /// @notice Minimum undistributed reward required to close a round (derived at init from launchFactory preset 0).
    uint256 public minRoundReward;

    // ── Eligible Supply & Exclusions ────────────────────────────────────
    uint256 public totalEligibleSupply;
    mapping(address => uint256) public eligibleBalance;
    mapping(address => bool) public isExcluded;

    // ── Time-Weighted Round State ───────────────────────────────────────
    struct RoundSnapshot {
        uint256 rewardPerWeight; // scaled by ACC_PRECISION
        uint256 accAtEnd;        // accRewardPerToken immediately after this round closed
        uint64 startTime;
        uint64 endTime;
        uint256 totalWeight;
        uint256 distributed;
    }

    uint256 public currentRound;
    uint64 public currentRoundStart;
    uint64 public lastWeightUpdateTime;
    uint64 public lastRoundClosedAt;

    uint256 public currentRoundTotalWeight;
    uint256 public accRewardPerToken; // cumulative sum of (rewardPerWeight * duration) for passive holders
    uint256 public rewardRemainder;   // exact remainder carried across rounds (strict solvency)

    uint256 public lastRoundDistributed;
    uint256 public undistributed;
    uint256 public totalReceived;
    uint256 public totalClaimed;

    mapping(uint256 => RoundSnapshot) private _rounds;

    // ── Per-User Accounting ─────────────────────────────────────────────
    mapping(address => uint256) private _userLastRound;
    mapping(address => uint64) private _userLastUpdateTime;
    mapping(address => uint256) private _userRoundWeight;
    mapping(address => uint256) private _accruedRewards;
    /// @dev Isolated failed push payouts; only failed pushes age toward the 90-day expiry.
    mapping(address => uint256) private _failedPayouts;
    mapping(address => uint64) private _failedAt;

    // ── Parked-Fee Gradual Release Stream (V1.6) ────────────────────────
    uint256 public pendingParkedNotification;
    uint256 public streamedReserve;
    uint64 public lastStreamUpdate;
    uint64 public streamEnd;

    /// @dev Lock the implementation contract so it cannot be initialized directly.
    constructor() {
        _initialized = true;
    }

    // ── Initialization ──────────────────────────────────────────────────

    function initialize(
        address launchToken_,
        address rewardAsset_,
        address v3Pool_,
        address feeRouter_,
        address launchFactory_,
        address[] calldata initialExcluded_
    ) external {
        if (_initialized) revert AlreadyInitialized();
        if (
            launchToken_ == address(0) ||
            v3Pool_ == address(0) ||
            feeRouter_ == address(0) ||
            launchFactory_ == address(0)
        ) {
            revert ZeroAddress();
        }

        _initialized = true;
        launchToken = launchToken_;
        rewardAsset = rewardAsset_;
        v3Pool = v3Pool_;
        feeRouter = feeRouter_;
        launchFactory = launchFactory_;
        dividendFactory = msg.sender;

        // Core exclusions: burn addresses (0x0, 0x1, 0xdead), pool & factory, primary V3 pool, protocol contracts.
        _markExcluded(address(0));
        _markExcluded(BURN_ADDRESS_ONE);
        _markExcluded(DEAD_ADDRESS);
        _markExcluded(address(this));
        _markExcluded(msg.sender);
        _markExcluded(v3Pool_);
        _markExcluded(launchFactory_);
        _markExcluded(feeRouter_);

        uint256 len = initialExcluded_.length;
        for (uint256 i = 0; i < len; ++i) {
            address ex = initialExcluded_[i];
            if (ex != address(0)) {
                _markExcluded(ex);
            }
        }

        // Derive per-pool minimum round-close reward floor from launchFactory's preset 0 (~$3,000 / 4,000 ≈ $0.55-$0.75).
        // Stays strictly below keeper's ~$1.50 threshold across all 29 allowlisted quotes and any future quotes.
        uint256 preset0Mc = 0;
        if (launchFactory_.code.length > 0) {
            if (rewardAsset_ == NATIVE_ASSET) {
                try ILaunchFactoryPresets(launchFactory_).startingMcForPreset(0) returns (uint256 mc) {
                    preset0Mc = mc;
                } catch {}
            } else {
                try ILaunchFactoryPresets(launchFactory_).startingMcForQuotePreset(rewardAsset_, 0) returns (uint256 mc) {
                    preset0Mc = mc;
                } catch {}
            }
        }
        uint256 derivedFloor = preset0Mc / MIN_ROUND_REWARD_DIVISOR;
        minRoundReward = derivedFloor > 0 ? derivedFloor : 1;

        currentRound = 1;
        currentRoundStart = uint64(block.timestamp);
        lastWeightUpdateTime = uint64(block.timestamp);
    }

    function _markExcluded(address account) internal {
        if (!isExcluded[account]) {
            isExcluded[account] = true;
            emit ExclusionUpdated(account, true);
        }
    }

    // ── Transfer Hook (Never Reverts for Valid Transfers) ───────────────

    /// @notice Called by LaunchpadToken._update on every transfer, mint, or burn.
    /// @dev Makes ZERO external calls, is NOT gated by nonReentrant, and clamps defensively so valid
    ///      token transfers can never revert.
    function onTokenTransfer(address from, address to, uint256 value) external {
        if (msg.sender != launchToken) revert OnlyLaunchToken();
        if (value == 0 || from == to) return;

        _syncTotalWeight();

        if (!isExcluded[from]) {
            _settleAndTouchUser(from);
            uint256 prevBal = eligibleBalance[from];
            uint256 dec = value > prevBal ? prevBal : value;
            uint256 newBal = prevBal - dec;
            eligibleBalance[from] = newBal;
            totalEligibleSupply -= dec;

            // Full exit forfeits accumulated weight for the active round to remaining holders.
            if (newBal == 0) {
                uint256 forfeited = _userRoundWeight[from];
                if (forfeited > 0) {
                    uint256 sub = forfeited > currentRoundTotalWeight ? currentRoundTotalWeight : forfeited;
                    currentRoundTotalWeight -= sub;
                    _userRoundWeight[from] = 0;
                }
            }
        }

        if (!isExcluded[to]) {
            if (totalEligibleSupply == 0) {
                // Start a fresh anti-gaming round clock when the first eligible holder enters.
                currentRoundStart = uint64(block.timestamp);
                lastWeightUpdateTime = uint64(block.timestamp);
                currentRoundTotalWeight = 0;
            }
            _settleAndTouchUser(to);
            eligibleBalance[to] += value;
            totalEligibleSupply += value;
        }
    }

    // ── Permissionless Sync & Round Close ───────────────────────────────

    /// @notice Atomically attempts LP fee collection and FeeRouter pull, then closes the active round
    ///         and credits fees in full pro rata to time-weighted holder balances if MIN_ROUND_DURATION
    ///         has elapsed and both waiting rewards and total weight are non-zero.
    /// @dev Enforces MIN_COLLECT_GAS and rejects empty-data (OOG) collection reverts so callers cannot
    ///      under-supply gas to bypass LP fee collection and close a round early.
    function syncRewards() external nonReentrant returns (uint256 newlyArrived) {
        // 1. Atomic LP fee collection with anti-OOG-griefing protection (uncapped gas forwarding).
        address locker = IHolderDividendFactory(dividendFactory).lpLocker();
        if (locker != address(0) && locker.code.length > 0) {
            if (gasleft() < MIN_COLLECT_GAS) revert InsufficientGasForCollection();
            try ILpLockerCollect(locker).collectFeesForToken(launchToken) {} catch (bytes memory reason) {
                // Only swallow the exact benign NothingToCollect() selector (0x7b2c2fef).
                // Any OOG (empty data) or unexpected revert aborts syncRewards so rounds never close uncollected.
                if (reason.length < 4 || bytes4(reason) != NOTHING_TO_COLLECT_SELECTOR) {
                    revert CollectionFailed();
                }
            }
        }

        // 2. Pull any accrued fees from FeeRouter.
        if (rewardAsset == NATIVE_ASSET) {
            if (IFeeRouter(feeRouter).creatorFees(address(this)) > 0) {
                IFeeRouter(feeRouter).claimCreatorFees();
            }
        } else {
            if (IFeeRouter(feeRouter).creatorFeesQuote(address(this), rewardAsset) > 0) {
                IFeeRouter(feeRouter).claimCreatorFeesQuote(rewardAsset);
            }
        }

        // 3a. Drip any already-vested portion of previously queued parked-fee releases into undistributed.
        _dripStreamedReserve();

        // 3b. Measure exact newly arrived balance (captures FeeRouter pulls + any direct transfers).
        //     Proceeds tagged by LpLocker as parked-fee releases enter streamedReserve and vest linearly
        //     over PARKED_STREAM_DURATION (24h) starting now, preventing late buyers from sniping a backlog.
        uint256 bal = _assetBalance();
        uint256 accounted = totalReceived - totalClaimed;
        if (bal > accounted) {
            newlyArrived = bal - accounted;
            totalReceived += newlyArrived;
            uint256 toStream = pendingParkedNotification;
            if (toStream > 0) {
                if (toStream > newlyArrived) toStream = newlyArrived;
                // All FeeRouter credits were pulled in Step 2; clear pendingParkedNotification so
                // stale or rounded notifications can never carry over to mis-tag future unrelated fees.
                pendingParkedNotification = 0;
                uint256 oldReserve = streamedReserve;
                uint64 nowTs = uint64(block.timestamp);
                uint256 oldRemaining = (oldReserve > 0 && streamEnd > nowTs)
                    ? uint256(streamEnd) - uint256(nowTs)
                    : 0;
                uint256 newReserve = oldReserve + toStream;
                // Dollar-weighted average remaining duration stops tiny repeated parked-fee chunks
                // from resetting streamEnd to now + 24h while keeping 24h anti-snipe protection
                // for large new parked releases.
                uint256 newRemaining = Math.mulDiv(oldReserve, oldRemaining, newReserve)
                    + Math.mulDiv(toStream, PARKED_STREAM_DURATION, newReserve, Math.Rounding.Ceil);
                if (newRemaining == 0) newRemaining = 1;
                if (newRemaining > PARKED_STREAM_DURATION) newRemaining = PARKED_STREAM_DURATION;
                streamedReserve = newReserve;
                lastStreamUpdate = nowTs;
                streamEnd = nowTs + uint64(newRemaining);
                emit ParkedReleaseQueued(toStream, newReserve, streamEnd);
            }
            undistributed += newlyArrived - toStream;
        } else if (pendingParkedNotification > 0) {
            pendingParkedNotification = 0;
        }

        // 4. Advance active round total weight to block.timestamp.
        _syncTotalWeight();

        // 5. Close round if anti-gaming min duration elapsed, rewards > 0, and weight > 0.
        uint256 distributedNow = 0;
        uint256 minCloseTime = uint256(currentRoundStart) + MIN_ROUND_DURATION;
        if (block.timestamp >= minCloseTime) {
            if (undistributed >= minRoundReward && currentRoundTotalWeight > 0) {
                uint256 rId = currentRound;
                uint64 rStart = currentRoundStart;
                uint64 nowTs = uint64(block.timestamp);
                uint256 duration = uint256(nowTs) - uint256(rStart);
                uint256 weight = currentRoundTotalWeight;
                uint256 amount = undistributed;
                undistributed = 0;

                // Exact 512-bit quotient + remainder carry guarantees strict solvency:
                // sum(W_k * q_k) = ACC_PRECISION * sum(R_k) - rewardRemainder <= ACC_PRECISION * sum(R_k)
                uint256 q = Math.mulDiv(amount, ACC_PRECISION, weight);
                uint256 rem = mulmod(amount, ACC_PRECISION, weight);
                uint256 rSum = rewardRemainder + rem;
                if (rSum >= weight) {
                    q += rSum / weight;
                    rSum = rSum % weight;
                }
                rewardRemainder = rSum;

                // Passive holders (who held B >= 1 for the entire round) can only exist when weight >= duration.
                // When weight >= duration, q * duration <= amount * ACC_PRECISION (cannot overflow).
                if (weight >= duration && q > 0) {
                    accRewardPerToken += q * duration;
                }

                _rounds[rId] = RoundSnapshot({
                    rewardPerWeight: q,
                    accAtEnd: accRewardPerToken,
                    startTime: rStart,
                    endTime: nowTs,
                    totalWeight: weight,
                    distributed: amount
                });

                lastRoundDistributed = amount;
                lastRoundClosedAt = nowTs;

                currentRound = rId + 1;
                currentRoundStart = nowTs;
                lastWeightUpdateTime = nowTs;
                currentRoundTotalWeight = 0;

                distributedNow = amount;

                emit RewardStreamUpdated(
                    rewardAsset,
                    amount,
                    duration > 0 ? amount / duration : 0,
                    currentRoundStart,
                    currentRoundStart + uint64(MIN_ROUND_DURATION)
                );
            } else if (currentRoundTotalWeight == 0 && totalEligibleSupply == 0) {
                // Zero-holder round: carry undistributed forward and reset clock cleanly.
                currentRoundStart = uint64(block.timestamp);
                lastWeightUpdateTime = uint64(block.timestamp);
            }
        }

        emit RewardsSynced(rewardAsset, newlyArrived, distributedNow, undistributed);
    }

    /// @notice Tags an incoming FeeRouter credit from LpLocker parked-fee swaps for gradual 24-hour streaming.
    /// @dev Callable only by the canonical LpLocker registered on dividendFactory; reverts OnlyLpLocker() otherwise.
    ///      Intentionally omits nonReentrant because syncRewards() calls LpLocker.collectFeesForToken() which invokes
    ///      this hook on the same call stack; it makes no state-changing external calls.
    /// @param amount Creator/dividend share (70%) of the swapped parked-fee proceeds.
    function notifyParkedRelease(uint256 amount) external {
        if (msg.sender != IHolderDividendFactory(dividendFactory).lpLocker()) revert OnlyLpLocker();
        if (amount == 0) return;
        pendingParkedNotification += amount;
    }

    function _dripStreamedReserve() internal {
        uint256 reserve = streamedReserve;
        if (reserve == 0) return;
        uint64 nowTs = uint64(block.timestamp);
        if (nowTs <= lastStreamUpdate) return;
        uint256 drip;
        if (nowTs >= streamEnd) {
            drip = reserve;
            streamedReserve = 0;
            lastStreamUpdate = nowTs;
        } else {
            uint256 elapsed = uint256(nowTs) - uint256(lastStreamUpdate);
            uint256 remaining = uint256(streamEnd) - uint256(lastStreamUpdate);
            drip = Math.mulDiv(reserve, elapsed, remaining);
            if (drip > 0) {
                streamedReserve = reserve - drip;
                lastStreamUpdate = nowTs;
            }
        }
        if (drip > 0) {
            undistributed += drip;
        }
    }

    // ── Claims (Pull & Permissionless Push) ─────────────────────────────

    function claim() external nonReentrant returns (uint256 amount) {
        amount = _claimSingle(msg.sender);
    }

    function claimFor(address user) external nonReentrant returns (uint256 amount) {
        if (user == address(0)) revert ZeroAddress();
        amount = _claimSingle(user);
    }

    /// @notice Permissionless keeper push payout. Gas-bounded and return-bomb safe for both native
    ///         OKB and ERC-20 reward assets. Failed recipients have their failed amount isolated in
    ///         _failedPayouts with a non-resetting 90-day pull expiry, without confiscating future
    ///         fresh rewards or reverting the rest of the batch.
    function batchClaimFor(address[] calldata users)
        external
        nonReentrant
        returns (uint256 paidCount, uint256 totalPaid)
    {
        uint256 len = users.length;
        if (len == 0) revert EmptyBatch();

        _syncTotalWeight();

        address asset = rewardAsset;
        for (uint256 i = 0; i < len; ++i) {
            address user = users[i];
            if (user == address(0) || isExcluded[user]) continue;
            // M-1: Skip users with 0 integer wei pending BEFORE settling to preserve sub-1-wei accrual across rounds.
            if (pendingRewards(user) == 0) continue;

            _settleAndTouchUser(user);
            uint256 fresh = _accruedRewards[user];
            uint256 priorFailed = _failedPayouts[user];
            uint256 amount = fresh + priorFailed;
            if (amount == 0) continue;

            _accruedRewards[user] = 0;
            _failedPayouts[user] = 0;
            totalClaimed += amount;

            bool ok = (asset == NATIVE_ASSET)
                ? _trySendNativeBounded(user, amount, PUSH_GAS_LIMIT)
                : _trySendERC20Bounded(asset, user, amount, PUSH_ERC20_GAS_LIMIT);

            if (ok) {
                if (_failedAt[user] != 0) {
                    _failedAt[user] = 0;
                }
                ++paidCount;
                totalPaid += amount;
                emit RewardsClaimed(user, asset, amount, msg.sender);
            } else {
                totalClaimed -= amount;
                if (priorFailed > 0) {
                    // Preserve prior failed payout and its original 90-day clock; do NOT age fresh rewards prematurely.
                    _failedPayouts[user] += priorFailed;
                    _accruedRewards[user] += fresh;
                } else {
                    // First failure: isolate this payout and start its 90-day pull clock.
                    _failedPayouts[user] += fresh;
                    _failedAt[user] = uint64(block.timestamp);
                }
                emit PayoutFailed(user, asset, amount);
            }
        }
    }

    // ── 90-Day Undeliverable Payout Expiry ──────────────────────────────

    /// @notice Returns an isolated undeliverable payout to the pot after 90 days if unclaimed.
    function reclaimExpired(address user) external nonReentrant returns (uint256 reclaimed) {
        uint64 failedAt = _failedAt[user];
        if (failedAt == 0 || block.timestamp < uint256(failedAt) + EXPIRY_DURATION) {
            revert PayoutNotExpired();
        }
        reclaimed = _failedPayouts[user];
        _failedAt[user] = 0;
        if (reclaimed == 0) revert NothingToClaim();

        _failedPayouts[user] = 0;
        undistributed += reclaimed;
        emit ExpiredPayoutReclaimed(user, rewardAsset, reclaimed);
    }

    function batchReclaimExpired(address[] calldata users)
        external
        nonReentrant
        returns (uint256 reclaimedCount, uint256 totalReclaimed)
    {
        uint256 len = users.length;
        if (len == 0) revert EmptyBatch();

        address asset = rewardAsset;
        for (uint256 i = 0; i < len; ++i) {
            address user = users[i];
            uint64 failedAt = _failedAt[user];
            if (failedAt == 0 || block.timestamp < uint256(failedAt) + EXPIRY_DURATION) continue;

            uint256 amount = _failedPayouts[user];
            _failedAt[user] = 0;
            if (amount == 0) continue;

            _failedPayouts[user] = 0;
            undistributed += amount;
            ++reclaimedCount;
            totalReclaimed += amount;
            emit ExpiredPayoutReclaimed(user, asset, amount);
        }
    }

    // ── Exclusions (Fixed at Initialization) ────────────────────────────

    /// @notice Disabled: only the primary V3 pool, protocol contracts, and burn addresses
    ///         (0x0, 0x1, 0xdead) are excluded. Other pools, lockers, multisigs, and smart wallets earn.
    function excludeV3Pool(address) external pure {
        revert ExclusionManagementDisabled();
    }

    /// @notice Disabled: core exclusions are immutable and no external address can be excluded.
    function setExcludedContract(address, bool) external pure {
        revert ExclusionManagementDisabled();
    }

    // ── Accounting Views ────────────────────────────────────────────────

    function pendingRewards(address user) public view returns (uint256) {
        if (isExcluded[user]) return 0;
        return _accruedRewards[user] + _failedPayouts[user] + _unsettledCompletedRounds(user);
    }

    function batchPendingRewards(address[] calldata users) external view returns (uint256[] memory amounts) {
        uint256 len = users.length;
        amounts = new uint256[](len);
        for (uint256 i = 0; i < len; ++i) {
            amounts[i] = pendingRewards(users[i]);
        }
    }

    /// @notice Returns isolated failed push payout amount and failure timestamp for a user.
    function failedPayoutOf(address user) external view returns (uint256 amount, uint64 failedAt) {
        return (_failedPayouts[user], _failedAt[user]);
    }

    /// @notice ABI-compatible summary view mapped to round state:
    ///         streamStart = current round start, periodFinish = earliest close time,
    ///         streamTotal = streamDistributed = last completed round payout.
    function streamInfo()
        external
        view
        returns (
            address asset,
            uint256 accRewardPerShare,
            uint256 streamTotal,
            uint256 streamDistributed,
            uint64 streamStart,
            uint64 periodFinish,
            uint256 undistributed_,
            uint256 totalReceived_,
            uint256 totalClaimed_,
            uint256 eligibleSupply
        )
    {
        asset = rewardAsset;
        accRewardPerShare = accRewardPerToken;
        streamTotal = lastRoundDistributed;
        streamDistributed = lastRoundDistributed;
        streamStart = currentRoundStart;
        periodFinish = currentRoundStart + uint64(MIN_ROUND_DURATION);
        undistributed_ = undistributed;
        totalReceived_ = totalReceived;
        totalClaimed_ = totalClaimed;
        eligibleSupply = totalEligibleSupply;
    }

    /// @notice Number of completed rounds.
    function roundCount() external view returns (uint256) {
        return currentRound > 0 ? currentRound - 1 : 0;
    }

    /// @notice Historical snapshot for a completed round (1-indexed).
    function roundInfo(uint256 roundId)
        external
        view
        returns (
            uint256 rewardPerWeight,
            uint256 accAtEnd,
            uint64 startTime,
            uint64 endTime,
            uint256 totalWeight,
            uint256 distributed
        )
    {
        RoundSnapshot storage rs = _rounds[roundId];
        return (rs.rewardPerWeight, rs.accAtEnd, rs.startTime, rs.endTime, rs.totalWeight, rs.distributed);
    }

    /// @notice Active-round and last-round summary for keeper and UI.
    function currentRoundInfo()
        external
        view
        returns (
            uint256 roundId,
            uint64 roundStart,
            uint64 earliestClose,
            uint256 liveTotalWeight,
            uint256 waitingRewards,
            uint256 lastRoundAmount,
            uint64 lastClosedAt
        )
    {
        roundId = currentRound;
        roundStart = currentRoundStart;
        earliestClose = currentRoundStart + uint64(MIN_ROUND_DURATION);
        liveTotalWeight = _liveTotalWeight();
        waitingRewards = undistributed;
        lastRoundAmount = lastRoundDistributed;
        lastClosedAt = lastRoundClosedAt;
    }

    /// @notice Returns a holder's live time-weight in the active round and the active round's live total weight.
    function roundWeight(address user) external view returns (uint256 userWeight, uint256 totalWeight) {
        totalWeight = _liveTotalWeight();
        if (isExcluded[user]) return (0, totalWeight);

        uint256 bal = eligibleBalance[user];
        if (_userLastRound[user] < currentRound) {
            userWeight = bal * (block.timestamp - uint256(currentRoundStart));
        } else {
            userWeight = _userRoundWeight[user] + bal * (block.timestamp - uint256(_userLastUpdateTime[user]));
        }
    }

    // ── Internal Accounting ─────────────────────────────────────────────

    function _claimSingle(address user) internal returns (uint256 amount) {
        _syncTotalWeight();
        if (!isExcluded[user]) {
            _settleAndTouchUser(user);
        }

        amount = _accruedRewards[user] + _failedPayouts[user];
        if (amount == 0) revert NothingToClaim();

        _accruedRewards[user] = 0;
        _failedPayouts[user] = 0;
        if (_failedAt[user] != 0) {
            _failedAt[user] = 0;
        }
        totalClaimed += amount;

        address asset = rewardAsset;
        if (asset == NATIVE_ASSET) {
            bool ok;
            assembly {
                ok := call(gas(), user, amount, 0, 0, 0, 0)
            }
            if (!ok) revert TransferFailed();
        } else {
            IERC20(asset).safeTransfer(user, amount);
        }

        emit RewardsClaimed(user, asset, amount, msg.sender);
    }

    function _syncTotalWeight() internal {
        if (block.timestamp > lastWeightUpdateTime) {
            currentRoundTotalWeight += totalEligibleSupply * (block.timestamp - uint256(lastWeightUpdateTime));
            lastWeightUpdateTime = uint64(block.timestamp);
        }
    }

    function _liveTotalWeight() internal view returns (uint256) {
        if (block.timestamp > lastWeightUpdateTime) {
            return currentRoundTotalWeight + totalEligibleSupply * (block.timestamp - uint256(lastWeightUpdateTime));
        }
        return currentRoundTotalWeight;
    }

    /// @dev Settles all completed rounds < currentRound in O(1) and materializes user's weight in currentRound.
    function _settleAndTouchUser(address user) internal {
        uint256 lastR = _userLastRound[user];
        uint256 curR = currentRound;
        uint256 bal = eligibleBalance[user];

        if (lastR < curR) {
            uint256 earned = _unsettledCompletedRounds(user);
            if (earned > 0) {
                _accruedRewards[user] += earned;
            }
            _userRoundWeight[user] = bal * (block.timestamp - uint256(currentRoundStart));
            _userLastUpdateTime[user] = uint64(block.timestamp);
            _userLastRound[user] = curR;
        } else if (block.timestamp > _userLastUpdateTime[user]) {
            if (bal > 0) {
                _userRoundWeight[user] += bal * (block.timestamp - uint256(_userLastUpdateTime[user]));
            }
            _userLastUpdateTime[user] = uint64(block.timestamp);
        }
    }

    /// @dev O(1) computation of rewards from all completed rounds since user's last active round.
    function _unsettledCompletedRounds(address user) internal view returns (uint256 earned) {
        uint256 lastR = _userLastRound[user];
        if (lastR == 0 || lastR >= currentRound) return 0;

        uint256 bal = eligibleBalance[user];
        RoundSnapshot storage rs = _rounds[lastR];

        // 1. Settle the single round in which the user was last active.
        uint256 finalWeight = _userRoundWeight[user];
        if (bal > 0 && rs.endTime > _userLastUpdateTime[user]) {
            finalWeight += bal * (uint256(rs.endTime) - uint256(_userLastUpdateTime[user]));
        }
        if (finalWeight > 0 && rs.rewardPerWeight > 0) {
            earned = Math.mulDiv(finalWeight, rs.rewardPerWeight, ACC_PRECISION);
        }

        // 2. Settle all subsequent completed rounds (lastR+1 .. currentRound-1) where balance was constant.
        if (bal > 0 && accRewardPerToken > rs.accAtEnd) {
            earned += Math.mulDiv(bal, accRewardPerToken - rs.accAtEnd, ACC_PRECISION);
        }
    }

    function _assetBalance() internal view returns (uint256) {
        if (rewardAsset == NATIVE_ASSET) {
            return address(this).balance;
        }
        return IERC20(rewardAsset).balanceOf(address(this));
    }

    function _trySendNativeBounded(address to, uint256 amount, uint256 gasLimit) internal returns (bool ok) {
        assembly {
            ok := call(gasLimit, to, amount, 0, 0, 0, 0)
        }
    }

    function _trySendERC20Bounded(address token, address to, uint256 amount, uint256 gasLimit)
        internal
        returns (bool ok)
    {
        bytes memory data = abi.encodeCall(IERC20.transfer, (to, amount));
        assembly {
            let callOk := call(gasLimit, token, 0, add(data, 0x20), mload(data), 0x00, 0x20)
            if callOk {
                let rsize := returndatasize()
                switch rsize
                case 0 {
                    ok := 1
                }
                default {
                    if iszero(lt(rsize, 0x20)) {
                        ok := eq(mload(0x00), 1)
                    }
                }
            }
        }
    }

    receive() external payable {
        if (rewardAsset != NATIVE_ASSET) revert NativeNotAccepted();
    }
}
