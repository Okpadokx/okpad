# OKPad Threat Model

This threat model describes what the deployed OKPad V1.2 contracts on X Layer Mainnet (`196`) do and do not guarantee, who can do what, and which risks remain. It is written from `contracts/src/` and from read-only checks of live state. It is not an external audit.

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
| **Staker** | Stake and unstake launch tokens in a dividend pool, claim dividends | Unstake in the same block as their latest stake |
| **Owner** (deployer `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` on 196) | `setLaunchFeeOKB`, `setQuote`, one-shot `setAndLockMainToken`, transfer or renounce ownership | Withdraw LP, change fee splits, change a launched token's recipient, quote, or tax, mint, pause, or blacklist |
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

## 4. Non-custodial guarantees (V1.2)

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

Live confirmation: all six LP NFTs of the six launched tokens are owned by `LpLocker` (`0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c`), and the wiring locks are set. Run `forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech` to re-check.

## 5. Threats and mitigations

### 5.1 Launch

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Launch into a pool pre-created at a manipulated price | Factory checks the pool address and requires `slot0` price to equal the expected `sqrtPriceX96`; otherwise `PoolPriceMismatch` | An attacker can still grief a specific predicted token address by creating its pool first; the creator retries with another salt |
| Front-running a vanity salt | Salt includes `msg.sender`, so another sender cannot reuse it | `launchNonce` is global, so any other launch before inclusion changes the predicted address (`SaltUsed` or a different address) |
| Quote not intended for launch | Allowlist checked on every launch | Owner can add or disable quotes for future launches |
| Excess tax | `extraTaxBps > 500` reverts | Tax is avoidable by swapping directly on the pool |

### 5.2 Trading and MEV

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Sniping at launch | Dev buy can be bundled in the launch transaction with `minTokensOut` | V1.2 has no anti-sniper opening fee; early buyers can buy in the launch block |
| Sandwiching the dev buy | `minTokensOut` on the initial buy | Creator must set a sensible minimum |
| Sandwiching fee collection swaps | None enforced: `LpLocker._swapTokenFees` uses `amountOutMinimum: 0` | A searcher can sandwich the launch-token-to-quote swap during `collectFees`, reducing quote proceeds that are split 70 / 10 / 20. LP principal is not affected |
| Zero-output fee swap | If the swap returns 0, the token fees are stored in `pendingTokenFees` and retried later | Those pending token fees are added to `totalTokenFeesCollected` again on the retry, so that counter can overstate totals. Balances are not affected |

### 5.3 Fees and buyback

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Unauthorized fee crediting | `routeFee` / `routeFeeToken` accept only the locker or locked tax router | None known |
| Fee redirection | Recipient must match `factory.feeRecipientOf(token)` | Creator chooses the recipient at launch and cannot change it later, including if the recipient is a contract that cannot claim |
| Buyback before a main token exists | Buybacks revert with `MainTokenNotLocked` | The 20% share accumulates until the owner locks a main token |
| Buyback sandwiching | Caller supplies `minTokensOut`; anyone can call | A caller can pass `minTokensOut = 0`, exposing the buyback swap to sandwiching |
| ERC-20 quote buyback | — | Deployed `FeeRouter` has no `receive()`, so `executeBuybackAndBurnQuote` reverts when unwrapping WOKB. Pending quote buyback balances stay in the contract until a new router is deployed. `_swapQuoteToWokb` also uses `amountOutMinimum: 1` |
| Claiming by a reverting recipient | Claims use checks-effects-interactions and revert on failure | A fee recipient contract that rejects native OKB cannot claim its OKB share |

### 5.4 Holder dividends

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Flash-loan dividend capture | `stake` syncs rewards before adding stake; `unstake` reverts in the same block as the latest stake | A staker can stake in one block and unstake in the next, capturing rewards synced in between |
| Capturing rewards accrued with no stakers | — | Rewards that arrive while `totalStaked == 0` are held as `undistributed` and go to whoever is staked at the next sync |
| Unsupported reward asset | `_ensureTrackedQuote` only tracks assets with a creator balance in `FeeRouter` or the launch's own ERC-20 quote; max 8 assets | Direct token donations of untracked assets are ignored |
| Griefing clone deployment | Clone parameters are fixed by the factory; deployment is permissionless and deterministic | None known |

### 5.5 Owner compromise

| Owner action | Effect |
| --- | --- |
| `setLaunchFeeOKB` | Changes the fee for future launches (no upper bound in code) |
| `setQuote` | Enables, disables, or reconfigures quotes for future launches |
| `setAndLockMainToken` | Chooses the buyback token once |
| `transferOwnership` / `renounceOwnership` | Moves or removes owner control. If renounced before the main token is locked, buybacks can never be enabled |

The owner cannot withdraw LP, change splits, alter launched tokens, or seize creator, treasury, or staker balances.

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
