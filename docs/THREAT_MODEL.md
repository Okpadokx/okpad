# OKPad Threat Model

This threat model describes what the deployed OKPad V1.4 contracts on X Layer Mainnet (`196`) do and do not guarantee, who can do what, and which risks remain. It is written from `contracts/src/` and from read-only checks of live state. This is internal analysis.

V2 (`contracts/src/v2/`) is in the repository but not deployed. Its known limitations are listed in section 8 and in [`ARCHITECTURE.md`](./ARCHITECTURE.md#67-known-v2-limitations-on-develop).

## 1. Assets

| Asset | Where it sits | Who should be able to move it |
| --- | --- | --- |
| LP NFTs for every launch | `LpLocker` | Nobody. There is no withdrawal path |
| Launch token liquidity inside the V3 pool | Uniswap V3 pool | Traders, through swaps only |
| Creator fee balances | `FeeRouter.creatorFees`, `creatorFeesQuote` | The fee recipient, by claiming |
| Treasury fee balances | `FeeRouter.treasuryFees`, `treasuryFeesQuote` | `platformTreasury`, by claiming |
| Buyback balances | `FeeRouter.pendingBuybackOKB`, `pendingBuybackQuote` | Buyback-and-burn of the locked main token |
| Staked launch tokens and dividends | `HolderDividendPool` clones | The staker who deposited them |
| Launch configuration (quote allowlist, launch fee) | `DirectLaunchFactory` | Owner, for future launches only |

## 2. Actors

| Actor | Capabilities | Cannot |
| --- | --- | --- |
| **Creator** | Launch a token, choose quote, preset, fee recipient, extra tax (0–5%), salt, and optional dev buy | Change any of those after launch; touch LP; mint more tokens |
| **Trader** | Swap directly on the V3 pool or through `TaxRouter`; set slippage limits | Withdraw liquidity; bypass the 1% pool fee |
| **Sniper / searcher** | Buy in the launch block or right after; sandwich permissionless swaps that have weak slippage bounds | Remove LP; change launch settings |
| **LP collector** (anyone) | Call `LpLocker.collectFees` to realize accrued swap fees and route them | Redirect fees: the recipient is always `factory.feeRecipientOf(token)` |
| **Fee recipient** | Claim its creator share; if it is a `HolderDividendPool`, stakers claim instead | Claim another recipient's balance |
| **Staker** | Stake and unstake launch tokens in a dividend pool, claim dividends | Claim dividends accrued before staking or drain another staker's principal |
| **Owner** (deployer `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` on 196) | `setLaunchFeeOKB`, `setQuote`, one-shot `setDividendFactory` (already locked on V1.4), one-shot `setAndLockMainToken`, `setBuybackExecutor`, transfer or renounce ownership | Withdraw LP, change fee splits, change a launched token's recipient, quote, or tax, mint, pause, or blacklist |
| **Platform treasury** (`0x3679a78B588e75877017875Da74ea62ea966239A`) | Claim treasury fees; receives each launch fee | Anything else in the protocol |
| **Relayer / frontend / RPC proxy** | Submit transactions and serve reads for users | Custody user funds: users sign their own transactions |

## 3. Trust boundaries

```
User wallet ──signed tx──▶ X Layer ──▶ OKPad contracts ──▶ Uniswap V3 (Pool, NPM, SwapRouter02, WOKB)
     │                                                         ▲
     └──▶ okpad.family (Next.js) ──▶ /api/rpc proxy ──▶ X Layer RPC
```

- **On-chain boundary.** OKPad trusts Uniswap V3 contracts and WOKB to behave as specified. It does not trust quote tokens beyond ERC-20 transfers; `SafeERC20` is used for transfers and approvals.
- **Off-chain boundary.** The web app, SDK, and RPC proxy are convenience layers. A compromised frontend can mislead a user about what they sign, but cannot move funds without a user signature. Users should check the contract addresses in [`DEPLOYMENT_RUNBOOK.md`](./DEPLOYMENT_RUNBOOK.md).
- **Owner boundary.** The owner key controls launch configuration and the one-time main-token lock. It has no custody over LP or user balances.

## 4. Non-custodial guarantees (V1.4)

| Guarantee | Why it holds | Source |
| --- | --- | --- |
| **Permanent LP lock** | LP NFTs are minted directly to `LpLocker`. The locker has no function to withdraw, decrease, transfer, or approve them. `lockPosition` can be called only by the factory and records each position once | `LpLocker.sol` |
| **Immutable main-token lock** | `setAndLockMainToken` succeeds once; `mainTokenLocked` never returns to false | `FeeRouter.sol` |
| **No mint authority** | `LaunchpadToken` mints the full supply once in its constructor and has no mint function | `LaunchpadToken.sol` |
| **No pause or blacklist** | No pause, blacklist, freeze, or transfer-hook logic exists in the token or routers | `contracts/src/` |
| **No transfer tax on the token** | The token is a standard ERC-20; the optional extra tax applies only to swaps routed through `TaxRouter` | `LaunchpadToken.sol`, `TaxRouter.sol` |
| **Fixed fee split** | `CREATOR_BPS = 7000`, `TREASURY_BPS = 1000`, `BUYBACK_BPS = 2000` are constants | `FeeRouter.sol` |
| **Immutable launch settings** | `feeRecipientOf`, `quoteOf`, and `extraTaxBpsOf` are written once at launch | `DirectLaunchFactory.sol` |
| **One-shot wiring** | Locker factory, fee router wiring, and tax router pointers lock after first set | `LpLocker.sol`, `FeeRouter.sol` |
| **No admin on dividends** | `HolderDividendFactory` and `HolderDividendPool` have no owner | `HolderDividendFactory.sol`, `HolderDividendPool.sol` |

Live confirmation: all six V1.4 contracts are Sourcify `exact_match` on X Layer 196, the wiring locks are set, and all launched LP NFTs are owned by `LpLocker` (`0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb`). Run `forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech` to re-check.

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
| Sandwiching fee collection swaps | `LpLocker` uses an adaptive `[60s, 300s]` Uniswap V3 TWAP oracle (with pool cardinality initialized to 32) and enforces a 5% max slippage bound (`9500 / 10000`) with NO zero-minimum fallback. If TWAP is unavailable, quote fees still route safely while token-side fees park in `pendingTokenFees`; callers other than `owner()` passing `minQuoteOut > 0` revert `TwapUnavailable()` | When TWAP is unavailable, only `owner()` may swap token-side fees without a TWAP floor (V1.4). Authorized collectors (`creator`, `feeRecipient`, `owner`) can use chunked `swapPendingTokenFees(token, amountIn, minQuoteOut)` when a full-balance swap would exceed 5% price impact; every chunk still respects the TWAP floor whenever TWAP is available |
| Parked / high-impact token fees | If TWAP is unavailable or the swap fails/returns 0, token-side fees are parked in `pendingTokenFees` without blocking quote-side fee routing. Authorized collectors can clear large parked balances in chunks via `swapPendingTokenFees(token, amountIn, minQuoteOut)` | `pendingTokenFees` remain parked until TWAP matures and an authorized collector clears them, or until `owner()` clears them while TWAP is unavailable |

### 5.3 Fees and buyback

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Unauthorized fee crediting | `routeFee` / `routeFeeToken` accept only the locker or locked tax router | None known |
| Fee redirection | Recipient must match `factory.feeRecipientOf(token)` | Creator chooses the recipient at launch and cannot change it later, including if the recipient is a contract that cannot claim |
| Buyback before a main token exists | Buybacks revert with `MainTokenNotLocked` | The 20% share accumulates until the owner locks a main token |
| Buyback sandwiching | `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` are restricted to the owner-set `buybackExecutor` (rotatable via `setBuybackExecutor`) and require strictly positive minimums (`minTokensOut > 0`, `minWokbOut > 0`) | Executor must still compute realistic off-chain slippage bounds |
| ERC-20 quote buyback & rigged-pool routing | `FeeRouter` implements `receive()` and `executeBuybackAndBurnQuote(quote, amountIn, path, minWokbOut, minTokensOut)` validates explicit 1–3 hop canonical Uniswap V3 paths (starts at `quote`, ends at `wokb`, every hop pool exists in `v3Factory`) with nonzero minimums on both legs | Executor selects the verified V3 route off-chain |
| Claiming by a reverting recipient | Claims use checks-effects-interactions and revert on failure | A fee recipient contract that rejects native OKB cannot claim its OKB share |

### 5.4 Holder dividends

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Flash-loan dividend capture | `stake` syncs rewards before adding stake, so rewards already released before a stake cannot be captured by staking after the fact; `unstake` reverts with `SameBlockUnstake` in the same block as the stake | The same-block guard does not stop an actor who stays staked for one or more later blocks |
| 1-block sniping of uncollected LP fees (NEW-M1) | **V1.4 (deployed):** none beyond the same-block guard. `stake` syncs only fees already in `FeeRouter`, not LP fees still uncollected in the Uniswap V3 position. **V1.5 (TODO-VERIFY):** synced rewards stream linearly to current stakers over 24 hours per reward asset, so a short stake earns only the fraction released while it is staked | **V1.4:** an actor can stake, trigger fee collection and `syncRewards()` in the same block, and unstake and claim in the next block, taking a pro-rata share of fees built up earlier (87.29% of the dividend share in the live-fork proof). **V1.5 (TODO-VERIFY):** a staker who stays staked for part of a stream still earns that part, and new rewards fold the unstreamed remainder into a fresh 24-hour stream |
| Capturing rewards accrued with no stakers (NEW-L1) | **V1.4 (deployed):** rewards that arrive while `totalStaked == 0` are held as `undistributed`. **V1.5 (TODO-VERIFY):** when staking resumes, `undistributed` starts a fresh 24-hour stream; when the last staker exits, active streams pause and their remainder returns to `undistributed` | **V1.4:** `undistributed` is released in full at the next sync, so a first staker with `1 wei` could take 100% of it and exit one block later. **V1.5 (TODO-VERIFY):** confirm with the final NEW-L1 regression tests |
| Unsupported reward asset | `_ensureTrackedQuote` only tracks assets with a creator balance in `FeeRouter` or the launch's own ERC-20 quote; max 8 assets | Direct token donations of untracked assets are ignored |
| Griefing clone deployment | Clone parameters are fixed by the factory; deployment is permissionless and deterministic | None known |

### 5.5 Owner compromise

| Owner action | Effect |
| --- | --- |
| `setLaunchFeeOKB` | Changes the fee for future launches (no upper bound in code) |
| `setQuote` | Enables, disables, or reconfigures quotes for future launches |
| `setAndLockMainToken` | Chooses the buyback token once |
| `setBuybackExecutor` | Rotates the address authorized to execute buyback-and-burn swaps |
| `transferOwnership` / `renounceOwnership` | Moves or removes owner control. If renounced before the main token is locked, buybacks can never be enabled |

The owner cannot withdraw LP, change splits, alter launched tokens, or seize creator, treasury, or staker balances.

### 5.6 Chain compatibility (V1.5)

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Bytecode using opcodes the target chain does not support | The V1.4 contracts were compiled for the Osaka EVM target and contained the `CLZ` opcode (`0x1e`), which X Layer Mainnet (`196`) rejects, so launches quoted in anything other than OKB reverted with `NotActivated`. V1.5 pins `evm_version = "cancun"` and `hardfork = "cancun"` in `contracts/foundry.toml`, pins OpenZeppelin Contracts `v5.7.0`, and runs `scripts/check-evm-opcodes.mjs` in CI to reject non-Cancun artifacts, oversized bytecode, and unsupported opcodes | The guard checks the compiled artifacts in the repository; deployed bytecode should still be compared with the verified build after each deployment |

## 6. Out of scope

- Bugs in Uniswap V3, WOKB, or quote token contracts.
- X Layer sequencer ordering and censorship.
- Market risk, token price movements, and creator conduct (names, metadata, socials).
- Wallet, frontend, and RPC provider compromise.
- Off-chain services such as indexers and metadata hosts.

## 7. Verification

- Source verification: all six deployed addresses are Sourcify `exact_match` (see runbook).
- Live invariants: `contracts/script/VerifyMainnet196.s.sol` (read-only).
- Tests: `cd contracts && forge test`.

## 8. V2 status

V2 is not deployed and should not be treated as production-ready. Known issues on `develop`: `afterSwap` records V4 tax without collecting it; trader attribution uses the router address; the Anti-MEV swap cap compares against the launch token's total supply; and V2 ERC-20 creator fees are not recognized by `HolderDividendPool`. Details are in [`ARCHITECTURE.md`](./ARCHITECTURE.md#67-known-v2-limitations-on-develop).
