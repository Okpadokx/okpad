/** DirectLaunchFactory.quoteConfig: whether a coin can be launched against, and at which starting market caps. */
export const quoteConfigAbi = [
  {
    type: "function",
    name: "quoteConfig",
    stateMutability: "view",
    inputs: [{ name: "quote", type: "address" }],
    outputs: [
      { name: "allowed", type: "bool" },
      { name: "decimals", type: "uint8" },
      { name: "preset0", type: "uint256" },
      { name: "preset1", type: "uint256" },
      { name: "preset2", type: "uint256" },
    ],
  },
] as const;

export const launchpadAbi = [
  { type: "function", name: "tokenCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "tokenDeployer",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "predictToken",
    stateMutability: "view",
    inputs: [
      { name: "creator", type: "address" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [{ type: "address" }],
  },
  { type: "function", name: "tokenAt", stateMutability: "view", inputs: [{ name: "index", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "function", name: "launchFeeOKB", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "getTokenInfo",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "token", type: "address" },
          { name: "creator", type: "address" },
          { name: "feeRecipient", type: "address" },
          { name: "name", type: "string" },
          { name: "symbol", type: "string" },
          { name: "metadataURI", type: "string" },
          { name: "createdAt", type: "uint256" },
          { name: "pool", type: "address" },
          { name: "positionId", type: "uint256" },
          { name: "startingMcOkb", type: "uint256" },
          { name: "tokenIsToken0", type: "bool" },
          { name: "quote", type: "address" },
          { name: "startingMc", type: "uint256" },
          { name: "extraTaxBps", type: "uint16" },
          { name: "quoteDecimals", type: "uint8" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "recipientTokens",
    stateMutability: "view",
    inputs: [{ name: "recipient", type: "address" }],
    outputs: [{ type: "address[]" }],
  },
  {
    type: "function",
    name: "launch",
    stateMutability: "payable",
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "metadataURI", type: "string" },
      { name: "feeRecipient", type: "address" },
      { name: "preset", type: "uint8" },
      { name: "salt", type: "bytes32" },
      { name: "minTokensOut", type: "uint256" },
    ],
    outputs: [
      { name: "token", type: "address" },
      { name: "positionId", type: "uint256" },
      { name: "tokensOut", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "launchQuoted",
    stateMutability: "payable",
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "metadataURI", type: "string" },
      { name: "feeRecipient", type: "address" },
      { name: "preset", type: "uint8" },
      { name: "salt", type: "bytes32" },
      { name: "minTokensOut", type: "uint256" },
      { name: "quote", type: "address" },
      { name: "extraTaxBps", type: "uint16" },
      { name: "quoteBuyAmount", type: "uint256" },
    ],
    outputs: [
      { name: "token", type: "address" },
      { name: "positionId", type: "uint256" },
      { name: "tokensOut", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "TokenLaunched",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "creator", type: "address", indexed: true },
      { name: "feeRecipient", type: "address", indexed: true },
      { name: "pool", type: "address", indexed: false },
      { name: "positionId", type: "uint256", indexed: false },
      { name: "startingMcOkb", type: "uint256", indexed: false },
      { name: "name", type: "string", indexed: false },
      { name: "symbol", type: "string", indexed: false },
      { name: "metadataURI", type: "string", indexed: false },
    ],
  },
  { type: "function", name: "MAX_LAUNCH_FEE_OKB", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "LAUNCH_OBSERVATION_CARDINALITY", stateMutability: "view", inputs: [], outputs: [{ type: "uint16" }] },
  { type: "error", name: "LaunchFeeTooHigh", inputs: [] },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pendingOwner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "transferOwnership", stateMutability: "nonpayable", inputs: [{ name: "newOwner", type: "address" }], outputs: [] },
  { type: "function", name: "acceptOwnership", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "event", name: "OwnershipTransferStarted", inputs: [{ name: "previousOwner", type: "address", indexed: true }, { name: "newOwner", type: "address", indexed: true }] },
] as const;

export const feeRouterAbi = [
  { type: "function", name: "mainToken", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "mainTokenLocked", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "platformTreasury", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pendingBuybackOKB", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalFeesCollected", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalCreatorFeesAccrued", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalTreasuryFeesAccrued", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalOkbSpentOnBuybacks", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalMainTokenBurned", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "treasuryFees", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "creatorFees", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "claimCreatorFees", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "creatorFeesQuote",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }, { name: "", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "claimCreatorFeesQuote",
    stateMutability: "nonpayable",
    inputs: [{ name: "quote", type: "address" }],
    outputs: [],
  },
  { type: "function", name: "claimTreasuryFees", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "event",
    name: "BuybackAndBurn",
    inputs: [
      { name: "okbSpent", type: "uint256", indexed: false },
      { name: "tokensBurned", type: "uint256", indexed: false },
    ],
  },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pendingOwner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "transferOwnership", stateMutability: "nonpayable", inputs: [{ name: "newOwner", type: "address" }], outputs: [] },
  { type: "function", name: "acceptOwnership", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "event", name: "OwnershipTransferStarted", inputs: [{ name: "previousOwner", type: "address", indexed: true }, { name: "newOwner", type: "address", indexed: true }] },
] as const;

export const lpLockerAbi = [
  {
    type: "function",
    name: "pendingTokenFees",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "swapPendingTokenFees",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "minQuoteOut", type: "uint256" },
    ],
    outputs: [{ name: "quoteOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "collectFeesForToken",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ name: "routedOkb", type: "uint256" }],
  },
  {
    type: "function",
    name: "positionOf",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pendingOwner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "transferOwnership", stateMutability: "nonpayable", inputs: [{ name: "newOwner", type: "address" }], outputs: [] },
  { type: "function", name: "acceptOwnership", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "event", name: "OwnershipTransferStarted", inputs: [{ name: "previousOwner", type: "address", indexed: true }, { name: "newOwner", type: "address", indexed: true }] },
] as const;

export const erc20Abi = [
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
] as const;

export const wokbAbi = [
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export const poolAbi = [
  {
    type: "function",
    name: "slot0",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "observationIndex", type: "uint16" },
      { name: "observationCardinality", type: "uint16" },
      { name: "observationCardinalityNext", type: "uint16" },
      { name: "feeProtocol", type: "uint8" },
      { name: "unlocked", type: "bool" },
    ],
  },
  {
    type: "event",
    name: "Swap",
    inputs: [
      { name: "sender", type: "address", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "amount0", type: "int256", indexed: false },
      { name: "amount1", type: "int256", indexed: false },
      { name: "sqrtPriceX96", type: "uint160", indexed: false },
      { name: "liquidity", type: "uint128", indexed: false },
      { name: "tick", type: "int24", indexed: false },
    ],
  },
] as const;

export const quoterAbi = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "fee", type: "uint24" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96After", type: "uint160" },
      { name: "initializedTicksCrossed", type: "uint32" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export const quoterPathAbi = [
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export const taxRouterAbi = [
  { type: "function", name: "buyWithOkb", stateMutability: "payable", inputs: [{ name: "token", type: "address" }, { name: "minTokensOut", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "buyWithQuote", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "quoteIn", type: "uint256" }, { name: "minTokensOut", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "sellForQuote", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "tokenIn", type: "uint256" }, { name: "minQuoteOut", type: "uint256" }], outputs: [{ type: "uint256" }] },
] as const;

export const swapRouterAbi = [
  {
    type: "function",
    name: "exactInputSingle",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "recipient", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "exactInput",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "path", type: "bytes" },
          { name: "recipient", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "unwrapWETH9",
    stateMutability: "payable",
    inputs: [
      { name: "amountMinimum", type: "uint256" },
      { name: "recipient", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "multicall",
    stateMutability: "payable",
    inputs: [{ name: "data", type: "bytes[]" }],
    outputs: [{ name: "results", type: "bytes[]" }],
  },
] as const;

export const holderDividendFactoryAbi = [
  { type: "function", name: "poolCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "poolAt", stateMutability: "view", inputs: [{ name: "index", type: "uint256" }], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "poolOf",
    stateMutability: "view",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "predictPool",
    stateMutability: "view",
    inputs: [{ name: "launchToken", type: "address" }],
    outputs: [{ type: "address" }],
  },
] as const;

// Automatic (no-staking) HolderDividendPool. Holders earn on eligibleBalance; payouts are
// pushed by the permissionless keeper, and claim() is the fallback pull for a holder.
export const holderDividendPoolAbi = [
  { type: "function", name: "launchToken", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "rewardAsset", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "totalEligibleSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "eligibleBalance",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "isExcluded",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "pendingRewards",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "streamInfo",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "asset", type: "address" },
      { name: "accRewardPerShare", type: "uint256" },
      { name: "streamTotal", type: "uint256" },
      { name: "streamDistributed", type: "uint256" },
      { name: "streamStart", type: "uint64" },
      { name: "periodFinish", type: "uint64" },
      { name: "undistributed", type: "uint256" },
      { name: "totalReceived", type: "uint256" },
      { name: "totalClaimed", type: "uint256" },
      { name: "eligibleSupply", type: "uint256" },
    ],
  },
  // Real round views and actions from HolderDividendPool.sol (CHANGES.md).
  { type: "function", name: "MIN_ROUND_DURATION", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "MIN_COLLECT_GAS", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "MIN_ROUND_REWARD_DIVISOR", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "EXPIRY_DURATION", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "minRoundReward", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "roundCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "roundInfo",
    stateMutability: "view",
    inputs: [{ name: "roundId", type: "uint256" }],
    outputs: [
      { name: "rewardPerWeight", type: "uint256" },
      { name: "accAtEnd", type: "uint256" },
      { name: "startTime", type: "uint64" },
      { name: "endTime", type: "uint64" },
      { name: "totalWeight", type: "uint256" },
      { name: "distributed", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "currentRoundInfo",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint256" },
      { name: "roundStart", type: "uint64" },
      { name: "earliestClose", type: "uint64" },
      { name: "liveTotalWeight", type: "uint256" },
      { name: "waitingRewards", type: "uint256" },
      { name: "lastRoundAmount", type: "uint256" },
      { name: "lastClosedAt", type: "uint64" },
    ],
  },
  {
    type: "function",
    name: "roundWeight",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      { name: "userWeight", type: "uint256" },
      { name: "totalWeight", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "failedPayoutOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      { name: "amount", type: "uint256" },
      { name: "failedAt", type: "uint64" },
    ],
  },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [{ name: "amount", type: "uint256" }] },
  { type: "function", name: "syncRewards", stateMutability: "nonpayable", inputs: [], outputs: [{ name: "newlyArrived", type: "uint256" }] },
  { type: "function", name: "reclaimExpired", stateMutability: "nonpayable", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "reclaimed", type: "uint256" }] },
  { type: "error", name: "ExclusionManagementDisabled", inputs: [] },
  { type: "error", name: "PayoutNotExpired", inputs: [] },
  { type: "error", name: "NativeNotAccepted", inputs: [] },
  { type: "error", name: "InsufficientGasForCollection", inputs: [] },
  {
    type: "event",
    name: "RewardsSynced",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "newlyArrived", type: "uint256", indexed: false },
      { name: "streamedNow", type: "uint256", indexed: false },
      { name: "undistributed", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "RewardStreamUpdated",
    inputs: [
      { name: "rewardAsset", type: "address", indexed: true },
      { name: "streamTotal", type: "uint256", indexed: false },
      { name: "rewardRate", type: "uint256", indexed: false },
      { name: "streamStart", type: "uint64", indexed: false },
      { name: "periodFinish", type: "uint64", indexed: false },
    ],
  },
  { type: "error", name: "CollectionFailed", inputs: [] },
  { type: "function", name: "PARKED_STREAM_DURATION", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "pendingParkedNotification", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "streamedReserve", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "lastStreamUpdate", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "streamEnd", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "event", name: "ParkedReleaseQueued", inputs: [{ name: "amount", type: "uint256", indexed: false }, { name: "streamedReserve", type: "uint256", indexed: false }, { name: "streamEnd", type: "uint64", indexed: false }] },
] as const;

export const multicall3Abi = [
  {
    type: "function",
    name: "aggregate3",
    stateMutability: "payable",
    inputs: [
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "allowFailure", type: "bool" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      {
        name: "returnData",
        type: "tuple[]",
        components: [
          { name: "success", type: "bool" },
          { name: "returnData", type: "bytes" },
        ],
      },
    ],
  },
] as const;

export const nonfungiblePositionManagerAbi = [
  {
    type: "function",
    name: "positions",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      { name: "nonce", type: "uint96" },
      { name: "operator", type: "address" },
      { name: "token0", type: "address" },
      { name: "token1", type: "address" },
      { name: "fee", type: "uint24" },
      { name: "tickLower", type: "int24" },
      { name: "tickUpper", type: "int24" },
      { name: "liquidity", type: "uint128" },
      { name: "feeGrowthInside0LastX128", type: "uint256" },
      { name: "feeGrowthInside1LastX128", type: "uint256" },
      { name: "tokensOwed0", type: "uint128" },
      { name: "tokensOwed1", type: "uint128" },
    ],
  },
  {
    type: "function",
    name: "collect",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenId", type: "uint256" },
          { name: "recipient", type: "address" },
          { name: "amount0Max", type: "uint128" },
          { name: "amount1Max", type: "uint128" },
        ],
      },
    ],
    outputs: [
      { name: "amount0", type: "uint256" },
      { name: "amount1", type: "uint256" },
    ],
  },
] as const;

