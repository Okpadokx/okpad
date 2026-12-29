// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IHolderDividendPool
/// @notice Per-token staked dividend vault that routes 100% of a launch's 70% creator fee share to token stakers.
interface IHolderDividendPool {
    event Staked(address indexed user, uint256 amount);
    event Unstaked(address indexed user, uint256 amount);
    event RewardsSynced(address indexed asset, uint256 newlyArrived, uint256 distributed, uint256 undistributed);
    event RewardsClaimed(address indexed user, address indexed asset, uint256 amount);
    event RewardAssetTracked(address indexed asset);

    function NATIVE_ASSET() external view returns (address);

    function ACC_PRECISION() external view returns (uint256);

    function MAX_REWARD_ASSETS() external view returns (uint256);

    function launchToken() external view returns (address);

    function feeRouter() external view returns (address);

    function launchFactory() external view returns (address);

    function dividendFactory() external view returns (address);

    function totalStaked() external view returns (uint256);

    function stakedBalance(address user) external view returns (uint256);

    function lastStakeBlock(address user) external view returns (uint256);

    function isTrackedAsset(address asset) external view returns (bool);

    function rewardAssets() external view returns (address[] memory);

    function assetState(address asset)
        external
        view
        returns (
            uint256 accRewardPerShare,
            uint256 undistributed,
            uint256 totalReceived,
            uint256 totalClaimed,
            uint256 accountedBalance
        );

    function pendingRewards(address user) external view returns (uint256);

    function pendingRewardsToken(address user, address asset) external view returns (uint256);

    function previewPendingRewards(address user, address asset) external view returns (uint256);

    function initialize(address launchToken_, address feeRouter_, address launchFactory_) external;

    function stake(uint256 amount) external;

    function unstake(uint256 amount) external;

    function syncRewards() external returns (uint256 distributed);

    function syncRewardsToken(address asset) external returns (uint256 distributed);

    function claim() external returns (uint256 amount);

    function claimToken(address asset) external returns (uint256 amount);

    function claimAll() external returns (uint256 assetsClaimed);
}
