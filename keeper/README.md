# OKPad dividend payout keeper

Off-chain keeper for OKPad automatic (no-staking) holder dividends on X Layer Mainnet (chain 196).

Holders earn automatically from the time-weighted rounds computed on-chain. The keeper only decides **when** to close a round, **which** holders to push to, **when** to reclaim expired failed payouts (>90 days), **when** to collect standard-token LP fees, and **when** to sweep accrued treasury fees. It never computes payout amounts itself, and every call it makes is permissionless. If the keeper stops, holders can still call `claim()` themselves.

## What one poll does

For each dividend pool (`HolderDividendFactory.poolCount()` / `poolAt(i)`, then `pool.launchToken()`):

1. **Estimate the holder-side fees accrued for the current round**, without collecting anything:
   - 70% of the LP fees still sitting in the locked Uniswap V3 position,
   - plus the creator-share credit already in `FeeRouter` for the pool,
   - plus rewards already in the pool waiting for the next round (`currentRoundInfo().waitingRewards`).
2. **Close the round** with `pool.syncRewards()` (sent with at least 1,000,000 gas, above the 600k `MIN_COLLECT_GAS` guard) only when the accrued amount is at least the round-close threshold for that quote (about $1.50), the on-chain minimum round length has passed (`currentRoundInfo().earliestClose`), and the round has eligible weight.
3. **Reclaim expired failed payouts (>90 days):** incrementally scans `PayoutFailed` logs on the pool, checks `failedPayoutOf(user)` against `EXPIRY_DURATION()`, and calls `pool.batchReclaimExpired(users)` to return expired funds to the reward pot (pruning cleared users from state).
4. **Find payout candidates** from the token's `Transfer` logs. Cold starts binary-search `eth_getCode` to start from the token's deployment block and cap scan work per run (`KEEPER_MAX_SCAN_BLOCKS`, default 200,000 blocks) so checkpoint progress is persisted safely without timing out. Incremental scans verify the checkpoint block hash and rescan on reorg.
5. **Read pending rewards** with `pool.batchPendingRewards(candidates)` in chunks of 200, and push payouts at or above the holder payout threshold (about $0.15) via `pool.batchClaimFor(holders)` in batches (default **50** holders, measured ~86k gas each).

After dividend pools:

6. **Collect LP fees on standard (non-dividend) tokens** via `LpLocker.collectFeesForToken(token)` when estimated uncollected fees reach the round-close threshold (~$1.50).
7. **Sweep accrued treasury fees** via permissionless `FeeRouter.claimTreasuryFees()` (native OKB) and `FeeRouter.claimTreasuryFeesQuote(quote)` across all allowed quotes when accrued fees reach the payout threshold (~$0.15).

## Thresholds & Live Price Refresh

`thresholds.json` has one row per allowed quote (all 29), with `roundCloseThreshold` (~$1.50) and `holderPayoutThreshold` (~$0.15) in the quote's smallest unit. By default (`KEEPER_LIVE_PRICES=true`), the keeper refreshes active non-stablecoin quote prices on-chain via X Layer QuoterV2 (`0xD1b797D92d87B688193A2B976eFc8D577D204343`) and falls back silently to `thresholds.json` on any RPC/quoter error.

Overrides:

| Variable | Meaning |
|---|---|
| `KEEPER_DEPLOYMENT_PATH` | deployment JSON (defaults to `../deployments/xlayer-196.json`) |
| `KEEPER_THRESHOLDS_PATH` | another thresholds JSON file |
| `KEEPER_LIVE_PRICES` | `true` (default) to refresh from QuoterV2; `false` for static file only |
| `KEEPER_ROUND_CLOSE_THRESHOLD` | per-quote override, e.g. `native:17557207233569380,0xB6CE...3061:1500000` |
| `KEEPER_MIN_PAYOUT` | per-quote holder payout override, same format (`native` = OKB) |
| `KEEPER_THRESHOLD_SCALE_BPS` | scale every table value (10000 = 1x, 20000 = 2x) |
| `KEEPER_SWEEP_TREASURY` | `true` (default) to sweep FeeRouter treasury fees |
| `KEEPER_COLLECT_STANDARD_TOKENS` | `true` (default) to collect LP fees on standard tokens |

## Safety

- **Dry-run by default.** Live sending requires `--execute` (or `KEEPER_EXECUTE=true`).
- **Dedicated low-balance keeper key** from `OKPAD_KEEPER_PRIVATE_KEY` only. The deployer key variable is never read, and a key belonging to the deployer/owner address is refused. Fund the keeper wallet with **0.01 OKB** (~500M gas at 20M wei). Live runs abort if balance is above `KEEPER_MAX_BALANCE_WEI` (default **0.02 OKB**) or below `KEEPER_MIN_BALANCE_WEI` (default **0.0005 OKB**).
- **Gas budget:** per-run gas budget (`KEEPER_RUN_GAS_BUDGET`, default 30M), per-tx max (`KEEPER_MAX_TX_GAS`, default 12M), >=1M gas floor on `syncRewards()`, default batch size **50** holders (~4.3M gas/tx at ~86k gas/holder).
- **Retries:** RPC failover between `https://xlayerrpc.okx.com` and `https://rpc.xlayer.tech`, exponential backoff with jitter, `Retry-After` on HTTP 429, idempotent raw-tx rebroadcasting.

## Unattended Hosting (GitHub Actions)

`.github/workflows/dividend-keeper.yml` runs every 5 minutes (`*/5 * * * *`) with:
- Concurrency group of 1 (`cancel-in-progress: false`) so two runs never race on the same nonce.
- Least-privilege permissions (`contents: read`) and all actions pinned to commit SHAs.
- Clean no-op (exit 0) when the `OKPAD_KEEPER_PRIVATE_KEY` repository secret is absent.
- Contract addresses read automatically from `deployments/xlayer-196.json` (overridable via repo variables `KEEPER_FACTORY`, `KEEPER_DIVIDEND_FACTORY`, `KEEPER_LP_LOCKER`, `KEEPER_FEE_ROUTER`, `KEEPER_START_BLOCK`).
- Scan checkpoint persisted across runs via `actions/cache/restore` + `actions/cache/save` on `keeper/keeper-data`.

## Usage

```bash
cd keeper
npm ci
npm run build

node dist/cli.js run --once             # one dry-run poll
node dist/cli.js run --daemon           # dry-run loop every KEEPER_INTERVAL_SECONDS (default 180)
node dist/cli.js run --once --execute   # live poll, needs OKPAD_KEEPER_PRIVATE_KEY
node dist/cli.js list                   # dividend tokens (read-only)
node dist/cli.js holders <token>        # holders rebuilt from Transfer logs (read-only)
node dist/cli.js estimate 50            # gas cost estimate
npm test
```
