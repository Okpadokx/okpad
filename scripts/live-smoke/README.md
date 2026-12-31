# Live smoke test

Launches one test token on X Layer through the live V1.6 `DirectLaunchFactory`, then buys, sells, collects pool fees and claims creator fees.

This spends real OKB. Use a dedicated test wallet, not the owner or deployer key.

## Requirements

- Foundry `cast`
- `python3`
- Node.js 20 or later
- A wallet with enough OKB for the 0.01 OKB launch fee, the buy, and gas

## Run

```bash
export XLAYER_RPC_URL="https://rpc.xlayer.tech"
export LIVE_SMOKE_PRIVATE_KEY="0x..."   # never printed
bash scripts/live-smoke/run.sh
```

Optional:

- `LIVE_SMOKE_NAME` and `LIVE_SMOKE_SYMBOL` set the token name and symbol; defaults depend on the current time
- `LIVE_SMOKE_SALT` uses a pre-mined 32-byte salt. Set `LIVE_SMOKE_NAME` and `LIVE_SMOKE_SYMBOL` to the values used when mining it
- `LIVE_SMOKE_BUY_WEI` defaults to `100000000000000` (0.0001 OKB)
- `LIVE_SMOKE_IMAGE`, `LIVE_SMOKE_TWITTER`, `LIVE_SMOKE_TELEGRAM`, `LIVE_SMOKE_WEBSITE` set the metadata stored at launch

The script finds a salt whose predicted token address ends in `0C0C`, launches with that salt, and prints every transaction hash plus the expected and observed result. Call results are read from `cast --json` so a launch fee, balance, or metadata string can be reused. It exits non-zero if a check fails.

The private key is read from the environment and is redacted if a command error would otherwise echo it.

## Pre-mine a salt

```bash
bash scripts/live-smoke/run.sh --mine-only
```

This reads the factory state, computes CREATE2 addresses locally, verifies the selected salt with one `predictToken` call, and prints the values to export. It sends no transaction. A salt is tied to the creator wallet, token name, token symbol and the creator's current launch nonce. The script rejects an invalid salt before launching.

After launch, the script reads the metadata from `DirectLaunchFactory.getTokenInfo` and compares the image, Twitter, Telegram and website values with the values sent at launch.

## Offline test

```bash
node --test scripts/test/live-smoke.test.mjs scripts/test/live-smoke-run.test.mjs
```
