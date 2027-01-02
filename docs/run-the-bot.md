# Run the Dividend Keeper Bot

Source: [`keeper/`](../keeper/README.md) and [`dividend-keeper.yml`](../.github/workflows/dividend-keeper.yml).

## What the Bot Does

On each tick, `@okpad/keeper` scans launched tokens from `DirectLaunchFactory` and:

1. Calls `syncRewards()` (which also closes a ready round) on `HolderDividendPool` instances that meet their reward threshold and round duration.
2. Optionally collects LP fees on standard tokens (`KEEPER_COLLECT_STANDARD_TOKENS`) and triggers permissionless `convertQuoteToBuyback` / `pokeBuyback` once `mainToken` is locked (`KEEPER_RUN_BUYBACKS`).
3. Persists cursor state to `state.json` (synced to the orphan `keeper-state` branch when run in GitHub Actions).

## Wallet and Gas Safety

- Use a **dedicated gas-only EOA** (`OKPAD_KEEPER_PRIVATE_KEY`). The keeper wallet holds no admin permissions and cannot withdraw user funds or LP.
- Keep a gas reserve (`KEEPER_MIN_BALANCE_WEI`). A run stops sending below that floor so the keeper keeps its funds.
- A high balance never stops the keeper. `KEEPER_MAX_BALANCE_WEI` only warns.
- Monitor low balance via `KEEPER_LOW_BALANCE_WARN_WEI`.
- Native payouts skip any holder whose reward is below the gas cost of paying that holder, including the 100,000 gas a native push can forward.
- The signed transaction is saved before broadcast. A later run rebroadcasts those same bytes, clears a hash that was never sent and cannot be found, or follows a replacement instead of waiting on the old hash. A failed nonce read sends nothing. The scheduled state check keeps that saved hash.
- GitHub Actions still runs every 15 minutes. After launch, an always-on host can tick every 5 minutes.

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

## If the Saved State Is Broken

The scheduled bot checks its saved state before it uses it. When a file is damaged, the run stops at "Restore durable state" and nothing is sent. The key is not loaded.

1. Find out who changed the [`keeper-state`](https://github.com/Okpadokx/okpad/commits/keeper-state) branch. Every normal commit there is by `okpad-keeper[bot]` and starts with `chore(keeper): checkpoint state`. Anything else means someone has write access who should not: follow [If something looks wrong](security/github-hardening.md#10-if-something-looks-wrong).
2. Delete the `keeper-state` branch on GitHub (**Branches**, then the bin icon). The next run starts a new branch and reads the history from the chain again. Payouts wait until that is done, which can take several runs. No rewards are lost.

## Permissionless Fallback

If the bot stops, **holder funds are not stuck**. Any wallet can call `syncRewards()` and `claim()` directly on a token's `HolderDividendPool`, or through the token page on [okpad.family](https://okpad.family).

## Security Watch

[`security-watch.yml`](../.github/workflows/security-watch.yml) runs [`keeper/src/watch.ts`](../keeper/src/watch.ts) every 10 minutes for every live version in `deployments/`. It has no key, sends no transactions, and has read-only access to the repository. It compares the contracts with the last run and alerts through `KEEPER_ALERT_WEBHOOK_URL`:

| Alert | Meaning |
| --- | --- |
| `ownership` | A transfer started, was cancelled or finished, on any of the five owned contracts |
| `main_token`, `admin_setting`, `launches` | The main token was set, any owner setting changed, or launches against a quote went off or on |
| `treasury_or_keeper` | The treasury or the links between contracts do not match the deployment file |
| `shortfall` | `FeeRouter`, `LpLocker` or a dividend pool holds less than it owes, or an LP position left the locker |
| `bytecode` | A contract's code differs from the first run |
| `fee_movement` | A `FeeRouter` balance moved by at least half and by about $1,000 or more since the last run |
| `low_balance`, `keeper_spend` | The keeper wallet is low, or spent more than `KEEPER_WATCH_MAX_SPEND_WEI_PER_HOUR` (default 0.01 OKB) |
| `watch_started`, `watch_gap` | There were no earlier readings, or too many blocks passed between runs. Check the owner by hand |

Serious alerts also turn the run red. Set the repository variable `KEEPER_WATCH_KEEPER_ADDRESS` to the bot's public address. The first run trusts what it finds, so check the owner it reports. To run it yourself: `cd keeper && npm ci && npm run build && npm run watch`.

GitHub can start scheduled runs late, so this is a smoke alarm and not a guard. What to do about an alert: [Incident Response](./incident-response.md).
