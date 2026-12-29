// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

    /// @title IHolderDividendPool
    /// @notice Interface for a pool that shares fees among a launch token's holders according to time-weighted balances.
    /// @dev Ordinary fees become eligible for distribution when a reward round closes. Released parked fees become
    ///      available linearly over 24 hours before a round distributes them.
interface IHolderDividendPool {
    error AlreadyInitialized();
    error ZeroAddress();
    error OnlyLaunchToken();
    error OnlyFactoryOwner();
    error NotAContract();
    error NotAV3Pool();
    error NothingToClaim();
    error TransferFailed();
    error EmptyBatch();

    event RewardsSynced(
        address indexed rewardAsset,
        uint256 newlyArrived,
        uint256 streamedNow,
        uint256 undistributed
    );
    event RewardStreamUpdated(
        address indexed rewardAsset,
        uint256 streamTotal,
        uint256 rewardRate,
        uint64 streamStart,
        uint64 periodFinish
    );
    event RewardsClaimed(
        address indexed user,
        address indexed rewardAsset,
        uint256 amount,
        address indexed caller
    );
    event PayoutFailed(
        address indexed user,
        address indexed rewardAsset,
        uint256 amount
    );
    event ExclusionUpdated(address indexed account, bool excluded);

    // Constants
    /// @notice Identifier for native OKB as a reward asset, the zero address.
    /// @dev Anyone can call. Never reverts.
    function NATIVE_ASSET() external view returns (address);
    /// @notice Burn address 0xdead, which is excluded from rewards.
    /// @dev Anyone can call. Never reverts.
    function DEAD_ADDRESS() external view returns (address);
    /// @notice Fixed-point scaling factor for rewards per weight, 1e36.
    /// @dev Anyone can call. Never reverts.
    function ACC_PRECISION() external view returns (uint256);
    /// @notice Alias of MIN_ROUND_DURATION kept for compatibility, 300 seconds.
    /// @dev Anyone can call. Never reverts.
    function STREAM_DURATION() external view returns (uint256);
    /// @notice Gas limit for each native OKB payment in batchClaimFor(), 100000.
    /// @dev Anyone can call. Never reverts.
    function PUSH_GAS_LIMIT() external view returns (uint256);

    // Identity
    /// @notice Launch token whose holders share this pool's rewards.
    /// @dev Anyone can call. Never reverts.
    function launchToken() external view returns (address);
    /// @notice Asset paid as rewards; zero means native OKB.
    /// @dev Anyone can call. Never reverts.
    function rewardAsset() external view returns (address);
    /// @notice Primary Uniswap V3 pool of the launch token.
    /// @dev Anyone can call. Never reverts.
    function v3Pool() external view returns (address);
    /// @notice FeeRouter from which this pool pulls its share of fees.
    /// @dev Anyone can call. Never reverts.
    function feeRouter() external view returns (address);
    /// @notice Launch factory for launchToken.
    /// @dev Anyone can call. Never reverts.
    function launchFactory() external view returns (address);
    /// @notice Account that initialized this pool, normally HolderDividendFactory.
    /// @dev Anyone can call. Never reverts.
    function dividendFactory() external view returns (address);

    // Accounting Views
    /// @notice Total launch tokens held by accounts eligible for rewards.
    /// @dev Anyone can call. Never reverts.
    function totalEligibleSupply() external view returns (uint256);
    /// @notice Returns an account's launch token balance that earns rewards.
    /// @dev Anyone can call. Never reverts.
    /// @param user Account to check.
    function eligibleBalance(address user) external view returns (uint256);
    /// @notice Returns whether an account is excluded from rewards. Exclusions are fixed at initialization.
    /// @dev Anyone can call. Never reverts.
    /// @param account Account to check.
    function isExcluded(address account) external view returns (bool);
    /// @notice Returns a user's claimable rewards from completed rounds, including failed payouts not yet reclaimed.
    ///         Returns zero for excluded users.
    /// @dev Anyone can call.
    /// @dev Reverts only on arithmetic overflow or underflow while calculating rewards.
    /// @param user Account whose pending rewards are read.
    /// @return Claimable rewards in the reward asset.
    function pendingRewards(address user) external view returns (uint256);
    /// @notice Returns pendingRewards() for each listed user, in the same order.
    /// @dev Anyone can call.
    /// @dev Reverts if calculating any user's pending rewards underflows or overflows.
    /// @param users Accounts whose pending rewards are read.
    /// @return amounts Pending rewards for each user, in the same order.
    function batchPendingRewards(address[] calldata users) external view returns (uint256[] memory amounts);

    /// @notice Returns a summary of the reward asset, cumulative rewards per token, last completed round, current round
    ///         timing, reward totals and eligible supply.
    /// @dev Anyone can call.
    /// @dev Never reverts; stored round timestamps fit in the returned types.
    /// @return asset Reward asset, or zero for native OKB.
    /// @return accRewardPerShare Cumulative reward per token for passive holders, scaled by ACC_PRECISION.
    /// @return streamTotal Rewards distributed by the last completed round.
    /// @return streamDistributed Same amount as streamTotal.
    /// @return streamStart Timestamp when the current round started.
    /// @return periodFinish Earliest time the current round can close.
    /// @return undistributed Rewards available to distribute when the next round closes.
    /// @return totalReceived Total rewards recorded by syncRewards().
    /// @return totalClaimed Total rewards successfully paid to holders.
    /// @return eligibleSupply Total launch tokens held by eligible accounts.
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
            uint256 undistributed,
            uint256 totalReceived,
            uint256 totalClaimed,
            uint256 eligibleSupply
        );

    // Initialization
    /// @notice Initializes a dividend pool clone once: sets its token and contracts, fixes reward exclusions, derives
    ///         the minimum round reward and starts round 1. The caller becomes dividendFactory.
    /// @dev Any caller can initialize an uninitialized pool. HolderDividendFactory deploys and initializes its clones
    ///      in the same transaction.
    /// @dev Reverts with AlreadyInitialized if already initialized, including on the implementation contract, or
    ///      ZeroAddress if launchToken_, v3Pool_, feeRouter_ or launchFactory_ is zero. A zero rewardAsset_ means
    ///      native OKB. If reading the factory's starting market cap fails, minRoundReward falls back to 1.
    /// @param launchToken_ Launch token whose holders share rewards.
    /// @param rewardAsset_ ERC-20 reward asset, or zero for native OKB.
    /// @param v3Pool_ Primary Uniswap V3 pool of the launch token.
    /// @param feeRouter_ FeeRouter from which the pool pulls fees.
    /// @param launchFactory_ Launch factory for the launch token.
    /// @param initialExcluded_ Additional accounts excluded from rewards; zero entries are ignored.
    function initialize(
        address launchToken_,
        address rewardAsset_,
        address v3Pool_,
        address feeRouter_,
        address launchFactory_,
        address[] calldata initialExcluded_
    ) external;

    // Transfer Hook
    /// @notice Updates eligible balances and settles holder rewards when launch tokens are transferred, minted or
    ///         burned. A full exit forfeits the sender's weight in the current round. Ignored when value is zero or
    ///         sender and recipient are the same.
    /// @dev Only launchToken can call.
    /// @dev Reverts with OnlyLaunchToken if the caller is not launchToken. Makes no external calls and can revert on
    ///      arithmetic overflow in reward accounting.
    /// @param from Sender, or zero for a mint.
    /// @param to Recipient, or zero for a burn.
    /// @param value Number of launch tokens transferred.
    function onTokenTransfer(address from, address to, uint256 value) external;

    // Permissionless Reward Sync
    /// @notice Collects liquidity fees and pulls fees from FeeRouter, accounts for newly received rewards and releases
    ///         vested parked fees. Closes the round if at least MIN_ROUND_DURATION has passed, undistributed rewards
    ///         reach minRoundReward and total weight is positive. Otherwise rewards keep waiting.
    /// @dev Anyone can call.
    /// @dev Reverts with InsufficientGasForCollection if a locker is present and gas left is below MIN_COLLECT_GAS.
    ///      Reverts with CollectionFailed if the locker fails for any reason other than NothingToCollect().
    /// @dev Also reverts if factory, FeeRouter or reward token calls fail, on accounting overflow, or with
    ///      ReentrancyGuardReentrantCall on reentry.
    /// @return newlyArrived Newly accounted reward asset amount.
    function syncRewards() external returns (uint256 newlyArrived);

    // Claims (Pull & Permissionless Push)
    /// @notice Pays the caller all of its claimable rewards from completed rounds, including any failed payouts not yet
    ///         reclaimed. Does not collect fees or close a round.
    /// @dev Anyone can call, but only to claim their own rewards.
    /// @dev Reverts with NothingToClaim if nothing is claimable or the caller is excluded, with TransferFailed or a
    ///      token error if payment fails, or with ReentrancyGuardReentrantCall on reentry.
    /// @return amount Rewards paid to the caller.
    function claim() external returns (uint256 amount);
    /// @notice Pays user all of its claimable rewards from completed rounds, including any failed payouts not yet
    ///         reclaimed. Does not collect fees or close a round.
    /// @dev Anyone can call; payment always goes to user.
    /// @dev Reverts with ZeroAddress if user is zero, NothingToClaim if nothing is claimable, TransferFailed or a token
    ///      error if payment fails, or ReentrancyGuardReentrantCall on reentry.
    /// @param user Holder who receives the rewards.
    /// @return amount Rewards paid to user.
    function claimFor(address user) external returns (uint256 amount);
    /// @notice Sends claimable rewards to each listed user with limited gas and returns the number of successful
    ///         recipients and total paid. Skips zero addresses, excluded users and users with nothing to claim.
    /// @dev Anyone can call; payment always goes to the listed users.
    /// @dev A failed individual payment does not revert: the payout is retained for the user to pull, and the first
    ///      failed payout starts a 90-day expiry clock.
    /// @dev Reverts with EmptyBatch if users is empty, on arithmetic overflow, or with ReentrancyGuardReentrantCall on
    ///      reentry.
    /// @param users Holders who receive their claimable rewards.
    /// @return paidCount Number of users successfully paid.
    /// @return totalPaid Total rewards successfully paid.
    function batchClaimFor(address[] calldata users) external returns (uint256 paidCount, uint256 totalPaid);

    // Exclusions
    /// @notice Disabled legacy function. Exclusions are fixed at initialization.
    /// @dev Anyone can call, but the call always reverts.
    /// @dev Always reverts with ExclusionManagementDisabled().
    function excludeV3Pool(address poolAddr) external;
    /// @notice Disabled legacy function. Exclusions are fixed at initialization.
    /// @dev Anyone can call, but the call always reverts.
    /// @dev Always reverts with ExclusionManagementDisabled().
    function setExcludedContract(address account, bool excluded) external;
}
