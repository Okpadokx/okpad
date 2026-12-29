# OKPad Architecture

Technical specification of the OKPad protocol on X Layer. Every constant, formula, and address in this document was read from `contracts/src/` on the `develop` branch and, where noted, cross-checked against live X Layer Mainnet (`196`) state with read-only `eth_call`s.

OKPad V1 is live as V1.5; V2 is not deployed:

- **V1.5 (live on Mainnet 196):** direct-to-Uniswap V3 launches. Seven core addresses are deployed and Sourcify exact-match verified (see [`DEPLOYMENT_RUNBOOK.md`](./DEPLOYMENT_RUNBOOK.md) and [`V1_5_MAINNET_VERIFICATION.md`](./V1_5_MAINNET_VERIFICATION.md)).
- **V1.4 (superseded):** the previous direct-to-Uniswap V3 deployment. Its contracts remain on-chain for existing tokens (see [`V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md)).
- **V2 (in the repository, not deployed):** a Uniswap V4 hook design (`contracts/src/v2/`). Nothing in V2 holds mainnet funds today.

## 1. Components

| Contract | Source | Role | Deployed on 196 |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `contracts/src/DirectLaunchFactory.sol` | Creates launch tokens, opens the single-sided V3 pool, mints the LP NFT straight into `LpLocker`, runs the optional dev buy, forwards the launch fee | Yes |
| `LaunchpadToken` | `contracts/src/LaunchpadToken.sol` | Fixed-supply ERC-20 + `ERC20Burnable`, minted once to the factory | Yes (one per launch) |
| `LpLocker` | `contracts/src/LpLocker.sol` | Holds every LP NFT permanently; collects V3 swap fees and forwards them to `FeeRouter` | Yes |
| `FeeRouter` | `contracts/src/FeeRouter.sol` | Splits collected fees 70 / 10 / 20, holds claimable balances, runs buyback-and-burn once a main token is locked | Yes |
| `TaxRouter` | `contracts/src/TaxRouter.sol` | Optional launch-time extra tax (0–5%) on swaps routed through it | Yes |
| `HolderDividendFactory` | `contracts/src/HolderDividendFactory.sol` | Deploys deterministic EIP-1167 `HolderDividendPool` clones with CREATE2 | Yes |
| `LaunchpadTokenDeployer` *(V1.5)* | `contracts/src/LaunchpadTokenDeployer.sol` | Extracted CREATE2 deployer for `LaunchpadToken` (one-shot `setFactory`, `predict`, `deploy`) keeping `DirectLaunchFactory` under EIP-170 | Yes (V1.5) |
| `HolderDividendPool` | `contracts/src/HolderDividendPool.sol` | Per-token dividend pool (superseded V1.4: staking vault; V1.5: automatic on-chain time-weighted rounds with wallet push payouts and `claim()` fallback) | Yes (V1.5 impl; V1.4 impl superseded) |
| `LaunchMath` | `contracts/src/libraries/LaunchMath.sol` | Fixed-point tick and sqrt-price helpers for non-WOKB quote ranges | Library (linked into the factory) |
| `OKPadV2Factory` | `contracts/src/v2/OKPadV2Factory.sol` | Registers and initializes V4 pools through `OKPadV2Hook` | No |
| `OKPadV2Hook` | `contracts/src/v2/OKPadV2Hook.sol` | V4 hook: LP removal lock, anti-snipe fee decay, modules, fee accounting | No |
| `ReferralVault` | `contracts/src/ReferralVault.sol` | Undeployed referral registry. Referrals currently pay no fees or rewards; `FeeRouter` pays no referral share | No |

## 2. V1 launch flow

```
Creator
  │  launch(...)  or  launchQuoted(...)        msg.value >= launchFeeOKB
  ▼
DirectLaunchFactory
  ├─ CREATE2 LaunchpadToken via LaunchpadTokenDeployer (V1.5; V1.4 deployed from the factory)   supply = 1,000,000,000e18
  ├─ positionManager.createAndInitializePoolIfNecessary(token0, token1, 10000, sqrtPriceX96)
  ├─ require slot0 sqrtPrice == expected sqrtPriceX96           (PoolPriceMismatch)
  ├─ positionManager.mint(single-sided, recipient = LpLocker)
  │      └─ LpLocker.lockPosition(token, tokenId)               (only factory)
  ├─ burn leftover launch tokens held by the factory
  ├─ send launchFeeOKB (0.01 OKB) to FeeRouter.platformTreasury()
  └─ optional dev buy: msg.value - launchFeeOKB (WOKB quote) or quoteBuyAmount (ERC-20 quote)
```

### 2.1 Token

`LaunchpadToken` mints `MAX_SUPPLY = 1_000_000_000 ether` once in its constructor to the factory. It has no mint function after deployment, no owner, no pause, no blacklist, and no transfer tax. Holders can burn their own tokens through `ERC20Burnable`.

### 2.2 Launch parameters and validation

| Rule | Source |
| --- | --- |
| `name` 1–32 bytes, `symbol` 1–12 bytes, `metadataURI` ≤ 2048 bytes | `_launch` |
| `extraTaxBps <= MAX_EXTRA_TAX_BPS` (500 = 5%) | `_launch`, `TaxTooHigh` |
| Quote must be allowlisted (`quoteConfig[quote].allowed`) | `QuoteNotAllowed` |
| `msg.value >= launchFeeOKB` | `LaunchFeeTooLow` |
| For a non-WOKB quote, `msg.value` must equal `launchFeeOKB` exactly | `UnexpectedValue` |
| `feeRecipient == address(0)` defaults to `msg.sender` | `_launch` |
| Preset must be 0, 1, or 2 | `InvalidPreset` |

### 2.3 Deterministic token address

```
deploySalt = keccak256(abi.encode(creator, salt, creatorNonce[creator]))
token      = CREATE2(tokenDeployer, deploySalt, keccak256(creationCode ‖ abi.encode(name, symbol, factory)))   (V1.5; V1.4 used CREATE2(factory, ...))
```

`creatorNonce[creator]` increments on each launch by that creator, so launches by other creators cannot change a mined salt; only the same creator launching first changes it. `predictToken` is a view helper for this calculation. If the predicted address already has code, the launch reverts with `SaltUsed`.

### 2.4 Pool and price

- Pool fee tier: `POOL_FEE = 10_000` (1%), tick spacing `200`.
- Usable tick bounds: `MIN_USABLE_TICK = -887_200`, `MAX_USABLE_TICK = 887_200`.
- The position is single-sided: the whole supply is deposited as the launch token, and zero quote is deposited.
- Ordering: `tokenIsToken0 = token < quote`.

**WOKB-quoted launches** use hardcoded ranges in `_range`:

| Preset | Starting market cap | token is token0: `tickLower` (upper = 887,200) | token is token0: `sqrtPriceX96` | token is token1: `tickUpper` (lower = -887,200) | token is token1: `sqrtPriceX96` |
| --- | --- | --- | --- | --- | --- |
| 0 (`PRESET_32`) | 32 OKB | -172,600 | 14,160,672,437,088,442,034,756,227 | 172,600 | 443,254,932,399,781,146,543,600,852,788,155 |
| 1 (`PRESET_100`) | 100 OKB | -161,200 | 25,039,136,918,650,194,307,097,883 | 161,200 | 250,679,083,876,963,342,606,219,872,040,704 |
| 2 (`PRESET_200`) | 200 OKB | -154,200 | 35,531,604,878,964,821,176,485,486 | 154,200 | 176,653,655,955,546,853,378,467,418,172,841 |

**ERC-20-quoted launches** compute the range with `LaunchMath.singleSidedRange(startingMc, TOTAL_SUPPLY, tokenIsToken0)`:

1. `target = sqrt(quoteAmount / tokenAmount) × 2^96` (arguments swapped when the token is token1), using `Math.mulDiv` and `Math.sqrt`.
2. `tick = getTickAtSqrtRatio(target)`.
3. If the token is token0: `tickUpper = 887,200`, `tickLower = floor_to_spacing(tick)`, and the pool is initialized at `tickLower - 1` (one tick below the range, so the position holds only the launch token).
4. If the token is token1: `tickLower = -887,200`, `tickUpper = ceil_to_spacing(tick)`, and the pool is initialized at `tickUpper + 1`.

After pool creation the factory checks that `v3Factory.getPool(...)` returns the created pool and that the live `slot0` price equals the expected `sqrtPriceX96`. This blocks a launch into a pool whose price was moved or pre-initialized by someone else.

### 2.5 Quote allowlist

The factory constructor allowlists WOKB with presets 32 / 100 / 200 OKB. The owner can add, reconfigure, or disable quotes with `setQuote`. `allowedQuotes` only grows: disabling a quote sets `allowed = false` but does not remove it from the array, so `allowedQuoteCount()` counts every quote that has ever been enabled. Live Mainnet 196 (V1.2) reports `allowedQuoteCount() == 29`, and all 29 entries in [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) match on-chain `quoteConfig` (allowed flag, decimals, and three presets) and the `allowedQuotes` order. Three thin xStock pools (`wHOODx`, `wCOINx`, `wAMZNx`) present in historical V1 were excluded in V1.1.

## 3. Fee math

### 3.1 Launch fee

`launchFeeOKB` starts at `0.01 ether` and is sent in full to `FeeRouter.platformTreasury()`. It is not split 70 / 10 / 20. The owner can change it with `setLaunchFeeOKB` (no cap in the contract).

### 3.2 Trading fee split (70 / 10 / 20)

Uniswap V3 charges a 1% swap fee on the pool. Anyone can call `LpLocker.collectFees(tokenId)` or `collectFeesForToken(token)`. On V1.5 Holder Dividends tokens, `LpLocker` accepts collection only from the token's dividend pool. For V1.5 Holder Dividends tokens, anyone can instead call the pool's `syncRewards()`, which collects the fees. The locker collects both sides of the position, swaps the launch-token side into the quote through SwapRouter02, and forwards the quote proceeds to `FeeRouter`.

`FeeRouter.routeFee` (native OKB) and `routeFeeToken` (ERC-20 quote) compute:

```
treasuryShare = fee × TREASURY_BPS / 10_000      TREASURY_BPS = 1000  (10%)
buybackShare  = fee × BUYBACK_BPS  / 10_000      BUYBACK_BPS  = 2000  (20%)
creatorShare  = fee − treasuryShare − buybackShare                    (≈70%, receives rounding dust)
```

- `routeFee` and `routeFeeToken` accept calls only from `LpLocker` or the locked `TaxRouter` (`OnlyFeeSource`).
- The recipient must equal `factory.feeRecipientOf(token)` (`RecipientMismatch`).
- `routeFeeToken` rejects `quote == wokb` and requires `factory.quoteOf(token) == quote`.
- `previewSplit(feeAmount)` returns the same three numbers as a pure view.

Creator shares accrue in `creatorFees[recipient]` (OKB) or `creatorFeesQuote[recipient][quote]`, and the recipient claims them with `claimCreatorFees` / `claimCreatorFeesQuote`. Treasury shares accrue in `treasuryFees` / `treasuryFeesQuote[quote]`. On V1.4 only `platformTreasury` can claim them; on V1.5 `claimTreasuryFees()` and `claimTreasuryFeesQuote(quote)` are permissionless and always send the funds to the immutable `platformTreasury`.

### 3.3 Buyback and burn (20%)

The 20% share accumulates in `pendingBuybackOKB` or `pendingBuybackQuote[quote]`. Buybacks require `mainTokenLocked == true`. `setAndLockMainToken` is owner-only, one-shot, and requires the token to be an OKPad launch token. Once locked, `mainToken` cannot be changed.

**V1.5:** there is no buyback executor. The executor-only `executeBuybackAndBurn(uint256 amountIn, uint256 minTokensOut)` and `executeBuybackAndBurnQuote(address quote, uint256 amountIn, bytes calldata path, uint256 minWokbOut, uint256 minTokensOut)` functions, `buybackExecutor`, and `setBuybackExecutor` are removed. Instead:

- `pokeBuyback()` (permissionless): spends a linearly paced clip of `pendingBuybackOKB`, wraps it into WOKB, swaps WOKB → `mainToken` on the 1% pool under a dual-window TWAP guard (30-minute and 3-minute TWAPs, one-sided check), and sends the bought tokens to `0x000000000000000000000000000000000000dEaD`. The caller receives a small OKB reward.
- `convertQuoteToBuyback(address quote)` (permissionless): converts a paced clip of `pendingBuybackQuote[quote]` to OKB along the owner-configured 1-hop or 2-hop V3 route for that quote, under the same TWAP guard, and adds the OKB (minus the caller reward) to `pendingBuybackOKB`.

Parameters, bounds, and route details are in [`FEES_AND_BUYBACK.md`](./FEES_AND_BUYBACK.md). On V1.4, buybacks used the executor-only functions above. V1.5 state when deployment was verified: `mainToken == address(0)` and `mainTokenLocked == false`, so no buyback had executed on the live V1.5 `FeeRouter`. The automatic buyback was tested on a separate mainnet deployment (see [`V1_5_MAINNET_VERIFICATION.md`](./V1_5_MAINNET_VERIFICATION.md#5-live-automatic-buyback-verification)).

Historical limitation of the initial V1 `FeeRouter`, fixed in V1.1: `executeBuybackAndBurnQuote` calls `IWOKB.withdraw`, which sends native OKB to `FeeRouter`, but `FeeRouter` has no `receive()` or payable `fallback()`. The unwrap therefore reverts, and the quote buyback path cannot complete until a new `FeeRouter` is deployed. The deployed contracts are immutable, so this is documented rather than patched in place.

### 3.4 Optional extra tax (0–5%)

`extraTaxBps` is chosen at launch, stored in `extraTaxBpsOf[token]`, and capped at `MAX_EXTRA_TAX_BPS = 500`. It applies only to swaps sent through `TaxRouter`:

| Function | Tax base | Formula |
| --- | --- | --- |
| `buyWithOkb` (WOKB-quoted tokens only) | OKB input | `tax = msg.value × taxBps / 10_000`, swap `msg.value − tax` |
| `buyWithQuote` (ERC-20-quoted tokens only) | quote input | `tax = quoteIn × taxBps / 10_000`, swap `quoteIn − tax` |
| `sellForQuote` | quote output | `tax = rawOut × taxBps / 10_000`, seller receives `rawOut − tax` |

Collected tax is forwarded to `FeeRouter` and split 70 / 10 / 20 like LP fees. The launch token itself is a plain ERC-20, so a trader who swaps directly against the Uniswap V3 pool (or through any other router) does not pay the extra tax. `TaxRouter` has no owner and no admin functions.

### 3.5 Holder dividends (100% of the creator share)

> **V1.5 update:** V1.5 replaces the V1.4 staking pool below with **automatic, no-staking holder dividends** using backward-looking time-weighted rounds computed 100% on-chain:
> - `LaunchpadTokenDeployer` deploys `LaunchpadToken` via `CREATE2` so `DirectLaunchFactory` stays well below the 24,576-byte EIP-170 limit. `LaunchpadToken` adds a one-shot `setDividendPool(address)` setter and an `_update` hook calling `HolderDividendPool.onTokenTransfer(from, to, value)` when dividends are enabled (zero overhead when disabled).
> - Each eligible holder's round weight is `balance × seconds held since the previous round`. When `syncRewards()` closes a round, accrued fees (including the creator share of optional extra tax, which `TaxRouter` forwards to `FeeRouter` for the launch's `feeRecipient`) are credited in full.
> - Selling everything (`balance == 0`) before a round closes forfeits that round's weight to the remaining holders; partial sells keep accumulated weight. There is no minimum balance or minimum holding time, and the creator counts like any holder.
> - Exclusions are fixed at pool initialization: burn addresses (`0x0`, `0x1`, `0xdead`), the dividend pool itself, `HolderDividendFactory`, the token's own V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the V3 position manager, and `TaxRouter`. Other contracts count as holders. `setExcludedContract` and `excludeV3Pool` stay in the ABI but always revert with `ExclusionManagementDisabled()`.
> - If total weight is `0`, fees carry over. A round can close only after `MIN_ROUND_DURATION` = 300 seconds and only when waiting rewards reach the pool's `minRoundReward` floor (preset-0 starting market cap / 4,000, minimum 1). For dividend tokens, LP fees are collected only through the pool's `syncRewards()`.
> - A permissionless keeper closes rounds around ~$1.50 accrued and pushes payouts directly to wallets (carrying over per-holder shares under ~$0.15; both configurable keeper settings), while any holder can call `claim()` directly on-chain as a fallback. Failed automatic pushes are isolated per holder and stay claimable for `EXPIRY_DURATION` = 90 days before anyone can return them to the pot with `reclaimExpired` / `batchReclaimExpired`. Push payouts are capped at `PUSH_GAS_LIMIT` = 100,000 gas (native OKB) and `PUSH_ERC20_GAS_LIMIT` = 150,000 gas (ERC-20).
> - Views: `roundInfo`, `roundWeight`, `roundCount`, `currentRoundInfo`, `failedPayoutOf`, plus `streamInfo()` compatibility view returning `streamStart = current round start` and `streamTotal = streamDistributed = last completed round amount`. See [`HOLDER_DIVIDENDS.md`](./HOLDER_DIVIDENDS.md).

#### Superseded V1.4 behavior (staking pools)

A creator who wants holder dividends sets the token's `feeRecipient` to the token's deterministic `HolderDividendPool`. Then 100% of the 70% creator share flows to that pool. There is no partial split: the fee recipient is a single address.

- `HolderDividendFactory` deploys EIP-1167 clones with `salt = bytes32(uint256(uint160(launchToken)))`, so `predictPool(launchToken)` is known before the token exists. `deployPool` and `ensurePool` are permissionless on V1.4. On V1.5 the factory deploys pools only through `deployPoolForLaunch(token, v3Pool, quote)`, callable only by the launch factory during `_launch`.
- The clone's constructor-equivalent `initialize` can run once; the implementation itself is initialized at construction so it cannot be initialized by anyone.
- Stakers call `stake(amount)` with launch tokens and earn rewards in native OKB (`address(0)`) and tracked ERC-20 quote assets, up to `MAX_REWARD_ASSETS = 8`.
- Accounting uses the standard accumulator with `ACC_PRECISION = 1e27`:
  ```
  perShare           = floor(pool × 1e27 / totalStaked)
  distributed        = ceil(perShare × totalStaked / 1e27)
  undistributed      = pool − distributed
  userPending       += floor(staked × (accRewardPerShare − userRewardPerSharePaid) / 1e27)
  ```
- `stake` syncs rewards before increasing the stake, so a new staker does not capture rewards that arrived earlier.
- `unstake` reverts with `SameBlockUnstake` if called in the same block as the user's latest `stake`, which blocks single-transaction flash-loan staking.
- If `totalStaked == 0`, incoming rewards are held in `undistributed` and paid out on the next sync after someone stakes.
- `syncRewards`, `syncRewardsToken`, `claim`, `claimToken`, and `claimAll` are permissionless to trigger for syncing; claims always pay `msg.sender`.

## 4. Contract call graph

```
                       ┌──────────────────────┐
   creator ───────────▶│ DirectLaunchFactory  │──CREATE2──▶ LaunchpadToken
                       └───┬───────────┬──────┘
             mint LP NFT   │           │ launchFeeOKB
                           ▼           ▼
   anyone ──collectFees▶ LpLocker   platformTreasury
                           │ routeFee / routeFeeToken
   trader ──▶ TaxRouter ───┤ (optional extra tax)
                           ▼
                       FeeRouter ──┬── creatorFees ──▶ feeRecipient (claim)
                                   │                   └─▶ HolderDividendPool ──▶ holders (V1.5 auto rounds / V1.4 stakers)
                                   ├── treasuryFees ─▶ platformTreasury (claim)
                                   └── pendingBuyback ─▶ buy and burn mainToken (after lock)

   HolderDividendFactory ──CREATE2 clone──▶ HolderDividendPool ──claimCreatorFees──▶ FeeRouter
```

Wiring pointers (all one-shot):

| Pointer | Set by | Lock flag |
| --- | --- | --- |
| `LpLocker.factory` | `LpLocker.setFactory` (owner) | `factoryLocked` |
| `FeeRouter.factory`, `FeeRouter.locker` | `FeeRouter.setWiring` (owner) | `wiringLocked` |
| `FeeRouter.taxRouter` | `FeeRouter.setTaxRouter` (owner) | `taxRouterLocked` |
| `FeeRouter.mainToken` | `FeeRouter.setAndLockMainToken` (owner) | `mainTokenLocked` |
| `DirectLaunchFactory.feeRouter`, `.lpLocker`, `.positionManager`, `.v3Factory`, `.swapRouter`, `.wokb` | constructor | `immutable` |
| `TaxRouter.factory`, `.feeRouter`, `.swapRouter`, `.wokb` | constructor | `immutable` |
| `HolderDividendFactory.poolImplementation`, `.feeRouter`, `.launchFactory` | constructor | `immutable` |

## 5. Storage invariants

These are the properties the design relies on. The read-only script [`contracts/script/VerifyMainnet196.s.sol`](../contracts/script/VerifyMainnet196.s.sol) checks the live ones marked (live).

1. **LP permanence.** `LpLocker` exposes no function that withdraws, decreases, transfers, or approves an LP NFT. `lockPosition` records each token and tokenId once. (live: every launched token's LP NFT is owned by `LpLocker`)
2. **Wiring is fixed after deployment.** `factoryLocked`, `wiringLocked`, and `taxRouterLocked` are true and their setters revert with "already locked". (live)
3. **Pointer consistency.** `factory.feeRouter == FeeRouter`, `factory.lpLocker == LpLocker`, `FeeRouter.factory == factory`, `FeeRouter.locker == LpLocker`, `FeeRouter.taxRouter == TaxRouter`, `LpLocker.factory == factory`, `TaxRouter.factory == factory`, `TaxRouter.feeRouter == FeeRouter`. (live)
4. **Split conservation.** `creatorShare + treasuryShare + buybackShare == fee` for every routed fee, because the creator share is the remainder.
5. **Fee source restriction.** Only the locker and the locked tax router can credit fees.
6. **Main token immutability.** After `mainTokenLocked` becomes true it can never return to false. (live: still false, `mainToken == 0`)
7. **Fixed token supply at launch.** `LaunchpadToken` supply is minted once; it can only decrease through burns.
8. **Launch record consistency.** `isLaunchToken[token]`, `quoteOf[token]`, `feeRecipientOf[token]`, and `extraTaxBpsOf[token]` are written once during `_launch` and never modified.
9. **Dividend clone determinism.** `poolOf[launchToken]` is set once; a second `deployPool` (V1.4) or `deployPoolForLaunch` (V1.5) reverts with `PoolAlreadyDeployed`.

## 6. V2 architecture (Uniswap V4 hook, not deployed)

### 6.1 Hook permissions

`OKPAD_V2_REQUIRED_FLAGS = BEFORE_INITIALIZE | BEFORE_REMOVE_LIQUIDITY | BEFORE_SWAP | AFTER_SWAP`. `DeployOKPadV2.s.sol` mines a CREATE2 salt so the hook address carries exactly these permission bits. `AFTER_SWAP_RETURNS_DELTA_FLAG` is not part of the required flags.

### 6.2 Launch registration

`OKPadV2Factory.registerAndInitializePool` resolves the fee recipient, asks the hook to `registerPool`, then calls `poolManager.initialize`. Pools use `DYNAMIC_FEE_FLAG` (`0x800000`).

Binary holder dividends: if `holderDividendsEnabled` is true, the fee recipient is `holderDividendFactory.ensurePool(launchToken)`; otherwise it is `params.feeRecipient` or `msg.sender`. V2 calls `ensurePool` through `ILegacyHolderDividendFactory`, which the V1.5 `HolderDividendFactory` does not implement, so V2 needs a legacy dividend factory or an update before it can use V1.5 pools.

`editableProfile` is stored at launch. If false, `updateMetadataURI` reverts with `ProfileImmutable`; if true, only the creator can update metadata.

### 6.3 Hook configuration limits

| Parameter | Limit |
| --- | --- |
| `buyTaxBps`, `sellTaxBps` | ≤ `MAX_TAX_BPS` = 500 (5%) each |
| `baseFeePips` | ≤ `MAX_BASE_FEE_PIPS` = 100,000 (10%) |
| `launchFeePips` | ≤ `MAX_LAUNCH_FEE_PIPS` = 500,000 (50%); must be ≥ `baseFeePips` when anti-snipe is on |
| `partnerFeeBps` | ≤ `MAX_PARTNER_FEE_BPS` = 500, carved out of the 10% treasury share |
| `exemptWallets` | ≤ `MAX_EXEMPT_WALLETS` = 32 |
| `autoBurnBps + deepenLpBps` | ≤ `MAX_MODULE_ALLOCATION_BPS` = 5,000 (50%) |
| `antiMevMaxSwapBps` | 1–10,000 when the Anti-MEV module is on |
| Custom anti-sniper `openingFeeBps` | `BASE_FEE_BPS` (100) to `MAX_OPENING_FEE_BPS` (9,900) when enabled |
| Custom anti-sniper `decayDurationSeconds` | `MIN_DECAY_DURATION` (5) to `MAX_DECAY_DURATION` (120) seconds when enabled |

### 6.4 Anti-snipe fee decay

Modes: `Off`, `Fast3s` (3 s), `Medium20s` (20 s), `Slow60s` (60 s). For a non-exempt trader during the window:

```
effectiveFee = baseFeePips + (launchFeePips − baseFeePips) × (duration − elapsed) / duration
```

Before or at `launchTimestamp` the fee is `launchFeePips`; at or after `duration` it is `baseFeePips`. `beforeSwap` returns `effectiveFee | OVERRIDE_FEE_FLAG`.

A pool can instead use the custom opening-fee decay through `OKPadV2Factory.registerAndInitializePoolWithAntiSniper` / `OKPadV2Hook.registerPoolWithAntiSniper`. It cannot be combined with a non-`Off` preset mode (`InvalidAntiSniperConfig`), and its base fee is fixed at `BASE_FEE_PIPS` (10,000 pips = 1%). When enabled, for a non-exempt trader:

```
feeBps = openingFeeBps − (openingFeeBps − BASE_FEE_BPS) × elapsed / decayDurationSeconds
```

At `elapsed == 0` the fee is `openingFeeBps`, and once `elapsed >= decayDurationSeconds` it stays at `BASE_FEE_BPS` (1%). The result is converted with `BPS_TO_PIPS = 100`. Exempt wallets always pay `baseFeePips`.

### 6.5 Liquidity lock

`beforeRemoveLiquidity` always reverts with `PermanentLpLock`.

### 6.6 Fee accounting

`depositAndAccrueFee(poolId, asset, amount)` pulls ERC-20 fees into the hook and splits them:

```
burnShare     = totalFee × autoBurnBps / 10_000      (if Auto-Burn enabled)
deepenShare   = totalFee × deepenLpBps / 10_000     (if Deepen-LP enabled)
distributable = totalFee − burnShare − deepenShare
creatorShare  = distributable × 7000 / 10_000
treasuryPool  = distributable × 1000 / 10_000
buybackShare  = distributable − creatorShare − treasuryPool
partnerShare  = min(distributable × partnerFeeBps / 10_000, treasuryPool)
treasuryShare = treasuryPool − partnerShare
```

`burnShare` is sent to `0x…dEaD`. Claims: creator fees go to `cfg.feeRecipient`; treasury fees only to `treasury`; partner fees only to `partnerFeeRecipient`; buyback fees only to `buybackVault`; deepen-LP fees to `buybackVault` or `treasury`.

### 6.7 Known V2 limitations on `develop`

These are recorded so reviewers do not mistake V2 for production-ready. V2 is not deployed.

1. `afterSwap` computes `taxFeePart` and adds `lpFeePart + taxFeePart` to `_poolAccounting`, but returns a zero delta and never calls `poolManager.take`. The V4 buy/sell tax is therefore not collected from traders, and the accounting totals are not backed by tokens. A later `depositAndAccrueFee` accrues the deposited amount again.
2. `_resolveTrader` returns the PoolManager `sender`, which is the router contract for swaps sent through a router. Anti-MEV throttles and `exemptWallets` therefore key on the router, not the end user.
3. The Anti-MEV max-swap check compares `amountSpecified` against `launchToken.totalSupply()` (1e27 for an 18-decimal token), regardless of which currency `amountSpecified` is denominated in.
4. The V1 dividend pools were built for V1 fee routing, so ERC-20 creator fees from a V2 pool are not claimable through them. Each V1.5 `HolderDividendPool` accepts exactly one reward asset (native OKB or the launch quote) and has no staking; V2 has not been rechecked against the V1.5 pool.

## 7. Off-chain components

| Path | Purpose |
| --- | --- |
| `web/` | Next.js app at https://okpad.family |
| `sdk/` | `@okpad/sdk` TypeScript SDK |
| `mcp/` | `@okpad/mcp` agent MCP server |
| `cli/` | `@okpad/cli` developer CLI backed by `@okpad/sdk` |
| `keeper/` | Off-chain keeper for V1.5 automatic holder dividends, standard-token LP fee collection, and treasury fee sweeps |
| `indexer/` | TypeScript X Layer event indexer |
| `deployments/` | Mainnet manifests for contracts, quotes, and live tests |
| `scripts/` | Manifest parity, RPC health, ABI export, and live mainnet checks |
