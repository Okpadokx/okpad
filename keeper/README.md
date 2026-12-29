# OKPad dividend payout keeper

Off-chain keeper for OKPad automatic (no-staking) holder dividends on X Layer Mainnet (chain 196).

Holders earn automatically from the time-weighted rounds computed on-chain. The keeper only decides **when** to close a round and **which** holders to push to. It never computes payout amounts itself, and every call it makes is permissionless. If the keeper stops, holders can still call `claim()` themselves.

## What one poll does

For each dividend pool (`HolderDividendFactory.poolCount()` / `poolAt(i)`, then `pool.launchToken()`):

1. **Estimate the holder-side fees accrued for the current round**, without collecting anything:
   - 70% of the LP fees still sitting in the locked Uniswap V3 position (read from the position manager and the pool's fee growth, with token-side fees valued at the pool price),
   - plus the creator-share credit already in `FeeRouter` for the pool,
   - plus rewards already in the pool that are waiting for the next round (`roundInfo().waitingRewards`).
2. **Close the round** with `pool.syncRewards()` only when the accrued amount is at least the round-close threshold for that quote (about $1.50) **and** the on-chain minimum round length has passed (`roundInfo().earliestClose`) **and** the round has eligible weight. `syncRewards()` collects the LP fees itself, pulls the FeeRouter credit and closes the round, so fees are not collected early and left sitting. Below the threshold the keeper sends nothing.
3. **Find payout candidates** from the token's `Transfer` logs. The scan is incremental, checkpointed with the block hash, rescanned on reorg, and chunked with automatic range halving. Candidates are every address that ever held the token, so rewards carried over from earlier rounds can still be pushed to someone who sold later. Excluded: `0x0`, `0x1`, `0xdead`, the token's own V3 pool, the dividend pool, the LP locker, the fee router, the launch factory and the dividend factory, plus `KEEPER_EXCLUDED_HOLDERS`. Other contracts (other pools, lockers, multisigs, smart wallets) count as holders. Current holder balances are cross-checked against `balanceOf`; on a mismatch the token's payouts are skipped for that run.
4. **Read pending rewards** with `pool.batchPendingRewards(candidates)` in chunks of 200, and keep holders whose pending amount is at least the holder payout threshold for that quote (about $0.15). Smaller amounts carry over.
5. **Push payouts** with `pool.batchClaimFor(holders)` in batches (default 100). The pool pays each holder directly.

The keeper never calls `excludeV3Pool` (disabled in the final spec).

## Thresholds

`thresholds.json` has one row per allowed quote (all 29), with `roundCloseThreshold` (about $1.50) and `holderPayoutThreshold` (about $0.15) in the quote's smallest unit. Prices are a snapshot from QuoterV2 `0xD1b797D92d87B688193A2B976eFc8D577D204343` on X Layer (see `pricedAt` / `priceBlock` in the file). Stablecoins are taken as $1.

Overrides:

| Variable | Meaning |
|---|---|
| `KEEPER_THRESHOLDS_PATH` | another thresholds JSON file |
| `KEEPER_ROUND_CLOSE_THRESHOLD` | per-quote override, e.g. `native:17557207233569380,0xB6CE...3061:1500000` |
| `KEEPER_MIN_PAYOUT` | per-quote holder payout override, same format (`native` = OKB) |
| `KEEPER_THRESHOLD_SCALE_BPS` | scale every table value (10000 = 1x, 20000 = 2x) |

Refresh the table when prices move a lot; thresholds are deliberately approximate.

## Safety

- **Dry-run by default.** Every transaction is simulated (`eth_call` + `eth_estimateGas`) and nothing is signed. Live sending requires `--execute` (or `KEEPER_EXECUTE=true`).
- **Dedicated keeper key** from `OKPAD_KEEPER_PRIVATE_KEY` only. The deployer key variable is never read, and a key that belongs to the deployer/owner address is refused. Keep only a small gas float on it (about 0.05 OKB). Live runs abort if the balance is above `KEEPER_MAX_BALANCE_WEI` (default 0.05 OKB) or below the reserve `KEEPER_MIN_BALANCE_WEI` (default 0.001 OKB).
- **Gas budget:** per-run gas budget (`KEEPER_RUN_GAS_BUDGET`, default 30M), per-transaction max (`KEEPER_MAX_TX_GAS`), gas price ceiling (`KEEPER_MAX_GAS_PRICE_WEI`), and a keeper balance reserve. Transactions that do not fit are deferred to the next poll.
- **Retries:** RPC failover between `https://xlayerrpc.okx.com` and `https://rpc.xlayer.tech`, exponential backoff with jitter, `Retry-After` on HTTP 429. A broadcast transaction that is not mined yet is never re-sent with a new nonce; the identical signed transaction is rebroadcast. Reverted transactions are retried only if simulation still succeeds.
- State (holder scans) is stored in `keeper-data/state.json` (`KEEPER_STATE_PATH`).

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
node dist/cli.js estimate 100           # gas cost estimate
npm test
```

New deployments: set `KEEPER_FACTORY`, `KEEPER_DIVIDEND_FACTORY`, `KEEPER_LP_LOCKER`, `KEEPER_FEE_ROUTER`, `KEEPER_START_BLOCK`.

## Hosting

The keeper polls every few minutes (default 3) and only sends transactions when a threshold is met, so it suits any scheduler that can run every 2 to 5 minutes:

- **GitHub Actions scheduled workflow** (`*/5 * * * *`): free for public repositories. Scheduled runs can start several minutes late at busy times, which only delays a round close. Store the keeper key as an Actions secret and the state file with `actions/cache` or an artifact; losing the state only causes a rescan.
- **Vercel Cron**: Hobby is limited to once per day, so it does not fit. Pro allows per-minute schedules.
- **A small always-on process** (`run --daemon` under systemd) on any low-cost VM or container host.

Run only one keeper instance at a time, so two instances do not race on the same nonce.

## Gas cost (estimate, X Layer gas price 20,000,001 wei)

Model: about 60k gas per payout transaction plus about 32k per native OKB recipient (about 55k per ERC-20 recipient). The design estimate for `batchClaimFor(100)` is about 3.5M gas.

| Holders paid | Native OKB payouts | ERC-20 payouts |
|---|---|---|
| 100 | about 3.26M gas, about 0.000065 OKB | about 5.56M gas, about 0.000111 OKB |
| 500 | about 16.3M gas, about 0.000326 OKB | about 27.8M gas, about 0.000556 OKB |

Add one `syncRewards()` per closed round (it also collects LP fees). Measure the real gas on the new contracts before launch.
