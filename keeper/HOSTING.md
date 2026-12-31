# Always-on keeper hosting (prepared, not deployed)

The keeper can run as a long-running daemon in addition to GitHub Actions' 15-minute
schedule (`.github/workflows/dividend-keeper.yml`). Running it as an always-on daemon
reduces payout latency to `KEEPER_INTERVAL_SECONDS` (default 180s) and enables continuous
dead-man's-switch heartbeat monitoring. Nothing in this document has been deployed and no
host has been paid for.

## What the container does

`keeper/Dockerfile` builds the keeper and starts:

```
node dist/deployments.js run --daemon --execute
```

That is the same dual-suite runner the scheduled workflow uses. While
`deployments/xlayer-196.json` only describes one deployment, it runs one suite. Once the
manifest records V1.5 as `previousV1_5` and a later deployment as current, every cycle
runs V1.5 first (state `/data/state.json`) and then the later deployment (state
`/data/state-v<version>.json`), one after the other, each as a single tick. The loop
repeats every `KEEPER_INTERVAL_SECONDS` (default 180). State lives in
`/data/state.json` on a persistent volume. The container health check runs
`node dist/cli.js health`, which fails when the last finished tick is older than
3 intervals. `SIGTERM` stops the loop and the running suite.

Build from the repository root:

```
docker build -f keeper/Dockerfile -t okpad-keeper .
docker run -d --restart unless-stopped -v okpad-keeper-data:/data \
  -e OKPAD_KEEPER_PRIVATE_KEY \
  -e KEEPER_ALERT_WEBHOOK_URL \
  -e KEEPER_HEARTBEAT_URL \
  okpad-keeper
```

Pass the keeper key only as a host secret. Never commit it or put it in the image.
`KEEPER_MAX_BALANCE_WEI` is optional and defaults to unlimited so incoming gas top-ups
never halt the keeper; set it to a positive wei value only if you want a hard balance ceiling.

## Alerts

| Condition | How it is detected |
|---|---|
| Bot stops | Daemon sends `stopped` on SIGTERM/exit. A killed process or dead host cannot send it, so each successful tick pings `KEEPER_HEARTBEAT_URL`; the heartbeat monitor alerts when pings stop. |
| Low OKB | `low_balance` when the keeper balance is below `KEEPER_LOW_BALANCE_WARN_WEI` (default 0.002 OKB) or a run aborts below the reserve. |
| Fails twice in a row | `repeated_failure` after `KEEPER_ALERT_AFTER_FAILURES` consecutive failed runs (default 2). Failure counts persist in `state.json` across separate one-shot GitHub Actions runs as well as daemon loops. |
| Fees stay parked | `parked_fees` when token-side fees are still parked at the end of a run. |

Delivery: stderr, `alerts.jsonl` beside the state file, and a JSON POST to
`KEEPER_ALERT_WEBHOOK_URL` when set (Slack and Discord incoming webhooks accept the
`text` / `content` fields). Without a webhook or heartbeat URL, alerts only appear in
the host logs and `alerts.jsonl`; nobody is notified.

## Recommended host

A small always-on container service with a persistent volume and a restart policy,
for example Fly.io Machines or Railway. Both can run this Dockerfile continuously.
Pick one only after the project owner approves the host and any cost. Pair it with a free
dead-man's-switch heartbeat (for example healthchecks.io) and a Slack or Discord
incoming webhook for `KEEPER_ALERT_WEBHOOK_URL`.
