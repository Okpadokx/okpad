# OKPad dividend payout keeper

Off-chain keeper for OKPad automatic (no-staking) holder dividends, standard-token LP collection, treasury fee sweeping, and auto-buybacks on X Layer Mainnet (chain 196).

Every call the keeper makes is permissionless. If the keeper stops, holders can still call `claim()` themselves.

## What one run does

1. **Multi-address incremental log scans (100-block chunks):**
   - Scans `Transfer` logs across all dividend tokens together in one multi-address `eth_getLogs` per 100-block chunk (with HTTP 400 `-32602` body parsing, block-range halving, and automatic address-list splitting if a multi-address query is rejected).
   - Scans `PayoutFailed` logs across all dividend pools together the same way.
   - Caches `deploymentBlock` per contract, checkpoints mid-scan every 20 chunks, and respects `KEEPER_RUN_TIME_BUDGET_MS` (default 150s).
2. **Per-token processing (isolated with exponential backoff):**
   - Calls `pool.syncRewards()` with >= **2,000,000 gas** (above `MIN_COLLECT_GAS = 1,500,000`), respecting on-chain `minRoundReward()` while still collecting when uncollected LP fees reach ~$1.50 so treasury fees flow.
   - Reclaims expired (>90d) failed payouts via `batchReclaimExpired(users)`.
   - When `syncRewards()` confirms in live mode, reads `batchPendingRewards` at the latest block so holders are paid via `batchClaimFor` (default batch **50**) **in the same run**.
   - One failing token is backed off exponentially (5m → 60m) and logged as a warning; it never stops other tokens or fails the job.
3. **Standard-token LP fee collection (isolated):** calls `LpLocker.collectFeesForToken(token)` when uncollected fees reach ~$1.50.
4. **Treasury fee sweep (isolated):** calls permissionless `FeeRouter.claimTreasuryFees()` and `FeeRouter.claimTreasuryFeesQuote(quote)` across all allowed quotes.
5. **Auto-buyback phase (isolated):** no-op until `FeeRouter.mainToken()` is locked; simulates & calls `convertQuoteToBuyback(quote)` and `pokeBuyback()`, treating not-due/price-guard reverts as skips.

## Hosting

- **GitHub Actions (`.github/workflows/dividend-keeper.yml`):** short single-tick runs every 15 minutes on offset minutes (`7,22,37,52 * * * *`). Concurrency group of 1, `OKPAD_KEEPER_PRIVATE_KEY` isolated from `GITHUB_TOKEN`, durable `state.json` on orphan branch `keeper-state` (pull fails loudly on network errors instead of resetting state), clean no-op if secret is absent. Dry runs are always a single tick.
- **Always-on host (`keeper/Dockerfile`):** build from repo root (`docker build -f keeper/Dockerfile -t okpad-keeper .`) and run with `-v okpad-keeper-data:/data -e OKPAD_KEEPER_PRIVATE_KEY=...`. Runs `--daemon --execute` every 300s, matching the 5-minute on-chain round.

## Failure Policy

The CLI exits non-zero **only** for run-wide problems (aborts such as balance below the reserve, gas ceiling, RPC down, enumeration/scan failure, or all dividend tokens failing). A high keeper balance only warns. Per-token failures back off that token and warn. Pending transactions halt further sends for that run to avoid nonce collisions and are not treated as failures.
