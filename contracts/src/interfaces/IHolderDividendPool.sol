// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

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
    function NATIVE_ASSET() external view returns (address); // address(0)
    function DEAD_ADDRESS() external view returns (address); // 0x000000000000000000000000000000000000dEaD
    function ACC_PRECISION() external view returns (uint256); // 1e36
    function STREAM_DURATION() external view returns (uint256); // 24 hours (86400)
    function PUSH_GAS_LIMIT() external view returns (uint256); // 30_000

    // Identity
    function launchToken() external view returns (address);
    function rewardAsset() external view returns (address); // address(0) for native OKB, else ERC-20 quote
    function v3Pool() external view returns (address);
    function feeRouter() external view returns (address);
    function launchFactory() external view returns (address);
    function dividendFactory() external view returns (address);

    // Accounting Views
    function totalEligibleSupply() external view returns (uint256);
    function eligibleBalance(address user) external view returns (uint256);
    function isExcluded(address account) external view returns (bool);
    function pendingRewards(address user) external view returns (uint256);
    function batchPendingRewards(address[] calldata users) external view returns (uint256[] memory amounts);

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

    // Initialization (called once by HolderDividendFactory)
    function initialize(
        address launchToken_,
        address rewardAsset_,
        address v3Pool_,
        address feeRouter_,
        address launchFactory_,
        address[] calldata initialExcluded_
    ) external;

    // Transfer Hook (called ONLY by launchToken._update)
    function onTokenTransfer(address from, address to, uint256 value) external;

    // Permissionless Reward Sync (pulls from FeeRouter & updates 24h stream)
    function syncRewards() external returns (uint256 newlyArrived);

    // Claims (Pull & Permissionless Push)
    function claim() external returns (uint256 amount);
    function claimFor(address user) external returns (uint256 amount);
    function batchClaimFor(address[] calldata users) external returns (uint256 paidCount, uint256 totalPaid);

    // Exclusions
    function excludeV3Pool(address poolAddr) external;
    function setExcludedContract(address account, bool excluded) external;
}
