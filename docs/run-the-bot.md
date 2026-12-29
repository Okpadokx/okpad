# Run the Dividend Keeper Bot

Source: [`keeper/`](../keeper/README.md) and [`dividend-keeper.yml`](../.github/workflows/dividend-keeper.yml).

## What the Bot Does

On each tick, `@okpad/keeper` scans launched tokens from `DirectLaunchFactory` and:

1. Calls `syncRewards()` and `closeRound()` on `HolderDividendPool` instances that meet their reward threshold and round duration.
2. Optionally collects LP fees on standard tokens (`KEEPER_COLLECT_STANDARD_TOKENS`) and triggers permissionless `convertQuoteToBuyback` / `pokeBuyback` once `mainToken` is locked (`KEEPER_RUN_BUYBACKS`).
3. Persists cursor state to `state.json` (synced to the orphan `keeper-state` branch when run in GitHub Actions).

## Wallet and Gas Safety

- Use a **dedicated gas-only EOA** (`OKPAD_KEEPER_PRIVATE_KEY`). The keeper wallet holds no admin permissions and cannot withdraw user funds or LP.
- Keep only small gas money in it (enforced by `KEEPER_MAX_BALANCE_WEI` and `KEEPER_MIN_BALANCE_WEI`).
- Monitor low balance via `KEEPER_LOW_BALANCE_WARN_WEI`.

## Running Locally (Build from Source)

```bash
cd keeper
npm ci
npm run build
# Dry run (no transactions broadcast)
node dist/cli.js run --once
# Live execution (requires OKPAD_KEEPER_PRIVATE_KEY in environment)
node dist/cli.js run --once --execute
```

## Hosting and Alerting

The repository includes a scheduled GitHub Actions workflow ([dividend-keeper.yml](../.github/workflows/dividend-keeper.yml)) running every 15 minutes. For production uptime, run the keeper on an always-on host (systemd or container) with alerts on:

- Two consecutive failed ticks.
- Keeper wallet OKB balance below `KEEPER_LOW_BALANCE_WARN_WEI`.
- Heartbeat timeout (no completed tick for > 30 minutes).

## Permissionless Fallback

If the bot stops, **holder funds are not stuck**. Any wallet can call `syncRewards()`, `closeRound()`, and `claim()` directly on a token's `HolderDividendPool`, or through the token page on [okpad.family](https://okpad.family).
