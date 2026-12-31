# OKPad Threat Model

> **Audit status:** There has been **no independent third-party audit yet**. This document records internal security review and testing by the OKPad team.

V1.6 is live on X Layer Mainnet (`196`). V1.5 no longer gets new launches from the site, but its tokens still trade, earn and pay dividends on it. V1.4 is superseded. This threat model covers V1.6 and V1.5 and, where noted, the earlier V1.4 contracts. What it says about V1.5 also holds for V1.6 unless a line says otherwise; the differences are listed in [Contracts](../contracts.md#what-changed-in-v16). It describes what these contracts do and do not guarantee, who can do what, and which risks remain. It is written from `contracts/src/` and from read-only checks of live state. This is internal analysis.

V2 (`contracts/src/v2/`) is in the repository but not deployed. Its known limitations are listed in section 8 and in [section 8](#8-v2-status).

## 1. Assets

| Asset | Where it sits | Who should be able to move it |
| --- | --- | --- |
| LP NFTs for every launch | `LpLocker` | Nobody. There is no withdrawal path |
| Launch token liquidity inside the V3 pool | Uniswap V3 pool | Traders, through swaps only |
| Creator fee balances | `FeeRouter.creatorFees`, `creatorFeesQuote` | The fee recipient, by claiming |
| Treasury fee balances | `FeeRouter.treasuryFees`, `treasuryFeesQuote` | `platformTreasury` only. On V1.4 only `platformTreasury` can call the claim; on V1.5 anyone can trigger `claimTreasuryFees` / `claimTreasuryFeesQuote`, and the funds still go only to the immutable `platformTreasury` |
| Buyback balances | `FeeRouter.pendingBuybackOKB`, `pendingBuybackQuote` | Buyback-and-burn of the locked main token |
| Launch token dividends (and staked tokens on V1.4 pools) | `HolderDividendPool` clones | On V1.5: holders keep tokens in their own wallets; dividend balances belong to eligible holders (auto-pushed by keeper or claimed via `claim()`, with 90-day expiry on failed automatic payouts). On V1.4: the staker who deposited tokens |
| Launch configuration (quote allowlist, launch fee) | `DirectLaunchFactory` | Owner, for future launches only |

## 2. Actors

| Actor | Capabilities | Cannot |
| --- | --- | --- |
| **Creator** | Launch a token, choose quote, preset, fee recipient, extra tax (0–5%), salt, and optional dev buy | Change any of those after launch; touch LP; mint more tokens |
| **Trader** | Swap directly on the V3 pool or through `TaxRouter`; set slippage limits | Withdraw liquidity; bypass the 1% pool fee |
| **Sniper / searcher** | Buy in the launch block or right after; sandwich permissionless swaps that have weak slippage bounds | Remove LP; change launch settings |
| **LP collector** (anyone) | Call `LpLocker.collectFees` to realize accrued swap fees and route them. On V1.5 Holder Dividends tokens, only the token's dividend pool can collect, and anyone can trigger that by calling the pool's `syncRewards()` | Redirect fees: the recipient is always `factory.feeRecipientOf(token)` |
| **Fee recipient** | Claim its creator share; if it is a `HolderDividendPool`, eligible holders receive payouts (V1.5 automatic rounds with `claim()` fallback; V1.4 stakers claim) | Claim another recipient's balance |
| **Dividend holder / keeper (V1.5) or Staker (V1.4)** | On V1.5: hold launch tokens in any non-excluded wallet to accrue time-weighted round shares automatically; anyone (or the keeper) can trigger `syncRewards()` / `batchClaimFor()` / `claim()`. On V1.4: stake and unstake launch tokens and claim dividends | Alter on-chain weight math, redirect another holder's payout, or drain principal |
| **Owner** (deployer `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` on 196) | `setLaunchFeeOKB`, `setQuote`, one-shot `setDividendFactory` (already locked on V1.4), one-shot `setAndLockMainToken`, `setBuybackExecutor` (V1.4 only), V1.5 buyback setters (`setBuybackSchedule`, `setBuybackCallerReward`, `setBuybackPriceGuard`, `setQuoteConversionRoute`, `lockQuoteConversionRoutes`, `setQuoteRoutePaused`, `proposeQuoteConversionRoute`, `executeQuoteConversionRoute`, `cancelQuoteConversionRoute`), transfer or renounce ownership | Withdraw LP, change fee splits, change a launched token's recipient, quote, or tax, mint, pause, or blacklist |
| **Platform treasury** (`0x3679a78B588e75877017875Da74ea62ea966239A`) | Receives treasury fees (V1.4: claims them itself; V1.5: any caller can trigger the sweep to it) and receives each launch fee | Anything else in the protocol |
| **Relayer / frontend / RPC proxy** | Submit transactions and serve reads for users | Custody user funds: users sign their own transactions |

## 3. Trust boundaries

```
User wallet ──signed tx──▶ X Layer ──▶ OKPad contracts ──▶ Uniswap V3 (Pool, NPM, SwapRouter02, WOKB)
     │                                                         ▲
     └──▶ okpad.family (Next.js) ──▶ /api/rpc proxy ──▶ X Layer RPC
```

- **On-chain boundary.** OKPad trusts Uniswap V3 contracts and WOKB to behave as specified. It does not trust quote tokens beyond ERC-20 transfers; `SafeERC20` is used for transfers and approvals.
- **Off-chain boundary.** The web app, SDK, and RPC proxy are convenience layers. A compromised frontend can mislead a user about what they sign, but cannot move funds without a user signature. Users should check the contract addresses in [Deploy and Release](../deploy.md).
- **Owner boundary.** The owner key controls launch configuration and the one-time main-token lock. It has no custody over LP or user balances.

## 4. Non-custodial guarantees (V1.4, V1.5 and V1.6)

| Guarantee | Why it holds | Source |
| --- | --- | --- |
| **Permanent LP lock** | LP NFTs are minted directly to `LpLocker`. The locker has no function to withdraw, decrease, transfer, or approve them. `lockPosition` can be called only by the factory and records each position once | `LpLocker.sol` |
| **Immutable main-token lock** | `setAndLockMainToken` succeeds once; `mainTokenLocked` never returns to false | `FeeRouter.sol` |
| **No mint authority** | `LaunchpadToken` mints the full supply once in its constructor and has no mint function | `LaunchpadToken.sol` |
| **No pause or blacklist** | No pause, blacklist, or freeze logic exists in the token or routers. The token has no transfer tax; V1.5 dividend tokens notify their dividend pool on transfer through `LaunchpadToken._update` | `contracts/src/` |
| **No transfer tax on the token** | The token is a standard ERC-20; the optional extra tax applies only to swaps routed through `TaxRouter` | `LaunchpadToken.sol`, `TaxRouter.sol` |
| **Fixed fee split** | `CREATOR_BPS = 7000`, `TREASURY_BPS = 1000`, `BUYBACK_BPS = 2000` are constants | `FeeRouter.sol` |
| **Immutable launch settings** | `feeRecipientOf`, `quoteOf`, and `extraTaxBpsOf` are written once at launch | `DirectLaunchFactory.sol` |
| **One-shot wiring** | Locker factory, fee router wiring, and tax router pointers lock after first set | `LpLocker.sol`, `FeeRouter.sol` |
| **No admin on dividends** | V1.4: `HolderDividendFactory` and `HolderDividendPool` have no owner. V1.5: the `HolderDividendPool` clones have no owner, but `HolderDividendFactory` inherits `Ownable2Step` and has one owner-only, one-shot call, `setTaxRouter` | `HolderDividendFactory.sol`, `HolderDividendPool.sol` |

To check the live contracts, run `forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech` in `contracts/`. It checks the wiring, the locks, the quotes and the owner of every launched LP NFT on V1.6. For V1.5, all seven contracts are Sourcify `exact_match`, and its launched LP NFTs are owned by its own `LpLocker` (`0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060`).

## 5. Threats and mitigations

### 5.1 Launch

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Launch into a pool pre-created at a manipulated price | Factory checks the pool address and requires `slot0` price to equal the expected `sqrtPriceX96`; otherwise `PoolPriceMismatch` | An attacker can still grief a specific predicted token address by creating its pool first; the creator retries with another salt |
| Front-running a vanity salt / concurrent launch race | Salt includes `msg.sender` and per-creator `creatorNonce[creator]`, so launches by other creators cannot shift a creator's predicted token address; atomic dividend attachment (`feeRecipient == dividendFactory`) deploys and wires the `HolderDividendPool` inside the launch tx | Only the same creator launching two concurrent txs races their own `creatorNonce` |
| Quote not intended for launch | Allowlist checked on every launch | Owner can add or disable quotes for future launches |
| Excess tax | `extraTaxBps > 500` reverts | Tax is avoidable by swapping directly on the pool |

### 5.2 Trading and MEV

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Sniping at launch | Dev buy can be bundled in the launch transaction with `minTokensOut` | V1.4 has no anti-sniper opening fee; early buyers can buy in the launch block |
| Sandwiching the dev buy | `minTokensOut` on the initial buy | Creator must set a sensible minimum |
| Sandwiching fee collection swaps | `LpLocker` uses an adaptive `[60s, 300s]` Uniswap V3 TWAP oracle (V1.6 initializes pool cardinality to `LAUNCH_OBSERVATION_CARDINALITY = 300`) and enforces a 5% max slippage bound (`9500 / 10000`) with a TWAP-derived `sqrtPriceLimitX96` (V1.6) so partial fills swap what fits and park any unspent remainder. If TWAP is unavailable, quote fees still route safely while token-side fees park in `pendingTokenFees`; callers other than `owner()` revert `TwapUnavailable()` | When TWAP is unavailable, only `owner()` may swap token-side fees without a TWAP floor. Authorized collectors (`creator`, `feeRecipient`/`HolderDividendPool`, `owner`) can clear parked fees via chunked `swapPendingTokenFees(token, amountIn, minQuoteOut)` when TWAP is available; every chunk enforces the TWAP floor, and dividend-token parked releases stream linearly over 24 hours (`PARKED_STREAM_DURATION`) in `HolderDividendPool` |
| Parked / high-impact token fees | If TWAP is unavailable or the swap fails/returns 0, token-side fees are parked in `pendingTokenFees` without blocking quote-side fee routing. Authorized collectors can clear large parked balances in chunks via `swapPendingTokenFees(token, amountIn, minQuoteOut)` | `pendingTokenFees` remain parked until TWAP matures and an authorized collector clears them, or until `owner()` clears them while TWAP is unavailable |

### 5.3 Fees and buyback

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Unauthorized fee crediting | `routeFee` / `routeFeeToken` accept only the locker or locked tax router | None known |
| Fee redirection | Recipient must match `factory.feeRecipientOf(token)` | Creator chooses the recipient at launch and cannot change it later, including if the recipient is a contract that cannot claim |
| Buyback before a main token exists | Buybacks revert with `MainTokenNotLocked` | The 20% share accumulates until the owner locks a main token |
| Buyback sandwiching | **V1.4 (superseded):** `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` are restricted to the owner-set `buybackExecutor` (rotatable via `setBuybackExecutor`) and require strictly positive minimums (`minTokensOut > 0`, `minWokbOut > 0`). **V1.5:** the executor path is removed. The permissionless `pokeBuyback()` and `convertQuoteToBuyback()` anchor on the more conservative of the long TWAP (up to `buybackTwapWindow`) and a 3-minute TWAP | **V1.4:** the executor must compute realistic off-chain slippage bounds. **V1.5:** the call reverts with `PriceOutOfRange()` if the spot price would give less than the TWAP-based output by more than the allowed deviation (`buybackMaxDeviationBps` for the main pool, the route's `maxDeviationBps` for quote hops). Favorable prices are allowed. The swap itself cannot move past the unfavorable limit (`sqrtPriceLimitX96`), the output must meet the anchor-based minimum (`Slippage()`), a fill below a quarter of the minimum clip reverts with `PartialFillTooSmall()`, and each call observes a cooldown and spends only a linearly paced clip |
| ERC-20 quote buyback & rigged-pool routing | **V1.4 (superseded):** `FeeRouter` implements `receive()` and `executeBuybackAndBurnQuote(quote, amountIn, path, minWokbOut, minTokensOut)` validates explicit 1–3 hop canonical Uniswap V3 paths (starts at `quote`, ends at `wokb`, every hop pool exists in `v3Factory`) with nonzero minimums on both legs. **V1.5:** callers cannot supply a path. `convertQuoteToBuyback(address quote)` uses only the owner-configured 1-hop or 2-hop route, and each hop is checked against that pool's dual-window TWAP | **V1.4:** executor selects the verified V3 route off-chain. **V1.5:** a quote without a configured route cannot be converted (`QuoteRouteNotConfigured()`); route choice depends on the owner. After deployment, `lockQuoteConversionRoutes()` fixes the pools of configured routes; the owner can still pause or resume a route and adjust its bounded deviation and clip amounts, and a route for an unconfigured quote can be added only through a proposal with a 48-hour public delay |
| Claiming by a reverting recipient | Claims use checks-effects-interactions and revert on failure | A fee recipient contract that rejects native OKB cannot claim its OKB share |

### 5.4 Holder dividends

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Flash-loan / short-hold dividend capture | **V1.5:** No staking; `LaunchpadToken._update` reports every transfer to `HolderDividendPool.onTokenTransfer`. Each round weights holders on-chain by `balance × seconds held since the previous round`, so a same-block flash loan has `0` seconds of weight, and selling out (`balance == 0`) before round close forfeits that round's weight. **V1.4 (superseded):** `stake` synced fees already in `FeeRouter` and `unstake` reverted with `SameBlockUnstake` in the same block | **V1.4:** The same-block guard did not stop an actor who stayed staked for one or more later blocks. **V1.5:** A round cannot close sooner than `MIN_ROUND_DURATION` = 300 seconds after it started, or while waiting rewards are below the pool's `minRoundReward` floor, so rapid close-and-reset attempts fail. A holder who keeps 1 wei avoids full-exit forfeiture, which matches the no-minimum-balance rule |
| 1-block sniping of uncollected LP fees (NEW-M1) | **V1.4 (superseded):** none beyond the same-block guard; `stake` synced only fees already in `FeeRouter`, not uncollected V3 LP fees. **V1.5:** backward-looking time-weighted rounds (`balance × seconds held`) mean buying just before fee collection and round close earns negligible weight relative to holders who held through the round, and exiting before round close forfeits the round's weight | **V1.4:** an actor could stake, trigger fee collection and `syncRewards()` in the same block, and unstake and claim in the next block, capturing 87.29% of the dividend share in the live-fork proof. **V1.5:** `syncRewards()` collects LP fees atomically with the round close, and `LpLocker` rejects collection calls on dividend tokens from anyone except the token's pool. Covered by `test_AntiSniping_MinRoundLength_And_LateBuyer`, `test_FullExit_ForfeitsRoundWeight_ToOtherHolders`, and `test_LpLocker_DividendToken_BlocksEarlyOutsiderAndCreatorCollection` |
| Capturing rewards accrued with zero eligible weight (NEW-L1) | **V1.4 (superseded):** rewards arriving while `totalStaked == 0` sat in `undistributed` and released in full at the next sync. **V1.5:** if total eligible weight is `0` when fees arrive, fees carry over to subsequent rounds rather than releasing to a single 1-wei holder | **V1.4:** a first staker with `1 wei` could take 100% of `undistributed` and exit one block later. **V1.5:** covered by `test_ZeroHolder_CarriesFees_And_ResetsClockOnFirstBuyer` |
| Keeper downtime or reverting recipient in push payouts | **V1.5:** Keeper calls are permissionless; if the keeper is offline, any holder can call `claim()` directly on-chain. Push payouts use bounded gas (`PUSH_GAS_LIMIT` = 100,000 for native OKB, `PUSH_ERC20_GAS_LIMIT` = 150,000 for ERC-20 quotes) so a reverting contract cannot block a batch. A failed push is isolated in `failedPayoutOf(user)` and stays claimable for `EXPIRY_DURATION` = 90 days before anyone can return it to the pot with `reclaimExpired` / `batchReclaimExpired`; later rewards are not aged by an earlier failure | **V1.5:** A recipient contract that never claims a failed automatic payout within 90 days loses it back to the pot. A smart wallet whose `receive()` needs more than 100,000 gas can have its push fail and its 90-day clock started by any caller; it can still pull with `claim()` at any time within those 90 days |
| Unsupported reward asset / exclusions | **V1.5:** Each pool tracks exactly one reward asset: native OKB or the token's verified quote asset. Exclusions are fixed at initialization to burn addresses (`0x0`, `0x1`, `0xdead`), the pool itself, `HolderDividendFactory`, the token's own V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the V3 position manager, and `TaxRouter`, while other contracts count as holders. `setExcludedContract` and `excludeV3Pool` revert with `ExclusionManagementDisabled()` | Direct donations of untracked ERC-20s are ignored |
| Griefing clone deployment / token hook tampering | Clone parameters and `LaunchpadToken.setDividendPool` are one-shot locked during `DirectLaunchFactory._launch()` (with `LaunchpadTokenDeployer.setFactory` one-shot locked) | None known. `LaunchpadTokenDeployer.setFactory` is `onlyOwner` and one-shot, so an uninitialized deployer cannot be front-run, and `deployPoolForLaunch` is callable only by the launch factory |

### 5.5 Owner compromise

| Owner action | Effect |
| --- | --- |
| `setLaunchFeeOKB` | Changes the fee for future launches, hard-capped at `MAX_LAUNCH_FEE_OKB = 1 OKB` (V1.6) |
| `setQuote` | Enables, disables, or reconfigures quotes for future launches |
| `setAndLockMainToken` | Chooses the buyback token once |
| `setBuybackExecutor` (V1.4 only; removed in V1.5) | Rotates the address authorized to execute buyback-and-burn swaps |
| `setBuybackSchedule`, `setBuybackCallerReward`, `setBuybackPriceGuard`, `setQuoteConversionRoute` (V1.5) | Change automatic buyback cadence, clip sizes, caller reward, TWAP price guard, and quote conversion routes, within fixed on-chain bounds (see [Contracts](../contracts.md)) |
| `transferOwnership` / `acceptOwnership` / `renounceOwnership` | Two-step `Ownable2Step` handoff on every ownable contract (V1.6) prevents accidental transfer to a wrong address. If renounced before the main token is locked, buybacks can never be enabled |

The owner cannot withdraw LP, change splits, alter launched tokens, or seize creator, treasury, or holder dividend balances.

### 5.6 Chain compatibility (V1.5 and V1.6)

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Bytecode using opcodes the target chain does not support | The V1.4 contracts were compiled for the Osaka EVM target and contained the `CLZ` opcode (`0x1e`), which X Layer Mainnet (`196`) rejects, so launches quoted in anything other than OKB reverted with `NotActivated`. V1.5 pins `evm_version = "cancun"` and `hardfork = "cancun"` in `contracts/foundry.toml`, pins OpenZeppelin Contracts `v5.7.0`, extracts `LaunchpadTokenDeployer` so `DirectLaunchFactory` stays well under EIP-170, and runs `scripts/check-evm-opcodes.mjs` in CI to reject non-Cancun artifacts, oversized bytecode, and unsupported opcodes | The guard checks the compiled artifacts in the repository; deployed bytecode should still be compared with the verified build after each deployment |

## 6. Out of scope

- Bugs in Uniswap V3, WOKB, or quote token contracts.
- X Layer sequencer ordering and censorship.
- Market risk, token price movements, and creator conduct (names, metadata, socials).
- Wallet, frontend, and RPC provider compromise.
- Off-chain services such as indexers and metadata hosts.

## 7. Verification

- Source verification: every deployed address is verified on Sourcify (see [Contracts](../contracts.md)), and CI compares the live bytecode with a build of the deployed commit.
- Live invariants: `contracts/script/VerifyMainnet196.s.sol` (read-only).
- Tests: `cd contracts && forge test`.

## 8. V2 status

V2 is not deployed and should not be treated as production-ready. Known issues on `develop`: `afterSwap` records V4 tax without collecting it; trader attribution uses the router address; the Anti-MEV swap cap compares against the launch token's total supply; and V2 ERC-20 creator fees are not recognized by `HolderDividendPool`. Details are in [section 8](#8-v2-status).
