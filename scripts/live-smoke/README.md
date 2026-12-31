# Live smoke test

Launches one test token on X Layer through the live V1.6 `DirectLaunchFactory`, then buys, sells, collects pool fees and claims creator fees.

This spends real OKB. Use a dedicated test wallet, not the owner or deployer key.

## Requirements

- Foundry `cast`
- `python3`
- A wallet with enough OKB for the 0.01 OKB launch fee, the buy, and gas

## Run

```bash
export XLAYER_RPC_URL="https://rpc.xlayer.tech"
export LIVE_SMOKE_PRIVATE_KEY="0x..."   # never printed
bash scripts/live-smoke/run.sh
```

Optional:

- `LIVE_SMOKE_BUY_WEI` defaults to `100000000000000` (0.0001 OKB)
- `LIVE_SMOKE_IMAGE`, `LIVE_SMOKE_TWITTER`, `LIVE_SMOKE_TELEGRAM`, `LIVE_SMOKE_WEBSITE` set the metadata stored at launch

The script finds a salt whose predicted token address ends in `0C0C`, launches with that salt, and prints every transaction hash plus the expected and observed result. Call results are read from `cast --json` so a launch fee, balance, or metadata string can be reused. It exits non-zero if a check fails.

The private key is read from the environment and is redacted if a command error would otherwise echo it.
