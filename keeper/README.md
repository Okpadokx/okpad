# OKPad dividend payout keeper

Off-chain keeper for OKPad automatic (no-staking) holder dividends on X Layer Mainnet (chain 196).

Holders earn automatically from the time-weighted rounds computed on-chain. The keeper only decides **when** to close a round, **which** holders to push to, **when** to reclaim expired failed payouts (>90 days), **when** to collect standard-token LP fees, and **when** to sweep accrued treasury fees. Every call it makes is permissionless. If the keeper stops, holders can still call `claim()` themselves.

## What one poll does

1. **Multi-address incremental log scans (100-block chunks):**
   - Scans `Transfer` logs across **all** dividend tokens together in one multi-address `eth_getLogs` call per 100-block chunk (matching X Layer's 100-block max range; HTTP 400 `-32602` error bodies are parsed and trigger automatic chunk halving).
   - Scans `PayoutFailed` logs across all dividend pools together the same way.
   - Cold starts binary-search `eth_getCode` once per contract (cached as `deploymentBlock` in `state.json`), checkpoint state mid-scan every 20 chunks, and respect `KEEPER_MAX_SCAN_BLOCKS` + `KEEPER_RUN_TIME_BUDGET_MS` (default 150s) so runs always finish and save cleanly.
2. **Per-token processing (error-isolated):**
   - **Round close & treasury fee flow:** calls `pool.syncRewards()` with at least **2,000,000 gas** (above `MIN_COLLECT_GAS = 1,500,000` + margin) when either (a) accrued rewards reach `max(keeperThreshold, pool.minRoundReward())`, `MIN_ROUND_DURATION` has elapsed, and eligible weight > 0, OR (b) uncollected LP fees alone reach ~$1.50 so treasury/buyback fees keep flowing.
   - **Expired failed-payout reclaim (>90d):** checks `failedPayoutOf(user)` against `EXPIRY_DURATION()` and calls `pool.batchReclaimExpired(users)`, pruning cleared users.
   - **Holder payouts:** verifies replayed balances against `balanceOf`, reads `batchPendingRewards(candidates)` in chunks of 200, and pushes payouts >= ~$0.15 via `batchClaimFor(batch)` (default batch size **50**, ~86k gas/holder).
3. **Standard-token LP fee collection (error-isolated):** collects LP fees via `LpLocker.collectFeesForToken(token)` when uncollected fees reach ~$1.50.
4. **Treasury fee sweep (error-isolated):** sweeps native OKB via `FeeRouter.claimTreasuryFees()` and ERC-20 quotes via `FeeRouter.claimTreasuryFeesQuote(quote)` across all allowed quotes when accrued fees reach ~$0.15.

## Safety & Fault Isolation

- **Dry-run by default.** Live sending requires `--execute` (or `KEEPER_EXECUTE=true`).
- **0.01 OKB hot keeper wallet:** key read only from `OKPAD_KEEPER_PRIVATE_KEY` (deployer key refused). Defaults: `KEEPER_MIN_BALANCE_WEI = 0.0005 OKB`, `KEEPER_LOW_BALANCE_WARN_WEI = 0.002 OKB`, `KEEPER_MAX_BALANCE_WEI = 0.02 OKB`.
- **Pending-tx halt:** if any transaction times out as `pending`, all further sends for the rest of the run are deferred so nonces never collide.
- **Loud failures:** CLI exits non-zero on aborts, errors, or failed/reverted/pending transactions (in daemon mode, exits immediately on abort or after `KEEPER_MAX_CONSECUTIVE_FAILURES = 3` consecutive failed ticks).
- **Clamped live prices:** refreshes active non-stablecoin quote prices via X Layer QuoterV2 (`0xD1b797D92d87B688193A2B976eFc8D577D204343`), clamped to within **3x** of the static `thresholds.json` snapshot, with per-quote source recorded in `report.priceSources`.

## Unattended Hosting (GitHub Actions)

`.github/workflows/dividend-keeper.yml` runs a single long-running daemon loop (~4 hours per job, ticking every 3 minutes) that cleanly self-dispatches its next run before job timeout, with a 30-minute `cron` schedule as a watchdog:
- Single runner enforced via `concurrency: { group: dividend-keeper-xlayer-196, cancel-in-progress: false }`.
- Durable state persisted on the dedicated orphan `keeper-state` branch (`keeper/scripts/sync-state-branch.sh`, committing ONLY validated `state.json` with secret-leakage guards).
- Clean no-op (exit 0) when `OKPAD_KEEPER_PRIVATE_KEY` secret is absent.
- Minimal permissions (`contents: write` for `keeper-state`, `actions: write` for self-dispatch) and SHA-pinned actions.
