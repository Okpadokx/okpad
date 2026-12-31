---
name: verify-okpad
description: Boot the OKPad site, run launch-path contract tests, and exercise token launch on a local X Layer fork. Use when proving a change, reviewing a pull request, or checking the launch flow. Never use mainnet keys or send a live transaction.
---

# Verify OKPad

This skill drives the real web app and a local fork of X Layer. It is for proof, not for a live launch.

The helper is `.cursor/skills/verify-okpad/scripts/control.mjs`. Run it from the repository root:

```bash
node .cursor/skills/verify-okpad/scripts/control.mjs doctor
```

Set `VERIFY_RUN_ID` when two runs might overlap. State lives in `/tmp/okpad-verify-$VERIFY_RUN_ID`. Evidence lives in `.cursor/skills/verify-okpad/artifacts/$VERIFY_RUN_ID` and must survive cleanup.

Never send a transaction to X Layer mainnet or testnet. The fork reads mainnet state and keeps writes on `127.0.0.1`. Never use a real wallet key. The only key this skill uses is the first account printed by the local `anvil` process.

## Launch

```bash
export PATH="$HOME/.foundry/bin:$PATH"
export VERIFY_RUN_ID="${VERIFY_RUN_ID:-local}"
node .cursor/skills/verify-okpad/scripts/control.mjs launch
```

Ready means:

- local fork RPC `http://127.0.0.1:8546` answers `eth_chainId` `0xc4`
- `http://127.0.0.1:3010/?tab=launch` returns HTTP 200

The app is started with `NEXT_PUBLIC_XLAYER_RPC_URL` pointed at the local fork. Do not drive an instance this run did not start.

## Doctor

```bash
node .cursor/skills/verify-okpad/scripts/control.mjs doctor
```

Doctor is read-only. It reports Node, Foundry, whether this run's app and fork are up, the fork chain id, and the evidence directory. If doctor fails, do not drive the app.

## Drive

Feature recipes are in [`features/`](features/README.md). The core launch path:

```bash
node .cursor/skills/verify-okpad/scripts/control.mjs drive-launch
node .cursor/skills/verify-okpad/scripts/control.mjs fork-launch
node .cursor/skills/verify-okpad/scripts/control.mjs contracts
```

`drive-launch` opens `/?tab=launch` and checks the connect-wallet step a user sees with no wallet. `fork-launch` launches one token on the local fork through `DirectLaunchFactory.launch`. `contracts` runs the quote-registry and LP-locker Foundry suites.

A pull request reviewer uses this skill where the change can affect the site or a launch. Run the affected tests or the web build, open the Vercel preview when the change is visible there, and capture command output or screenshots. One pass. Only correctness, security, and fund-safety issues block.

## Evidence

Keep:

- `doctor.json`
- `launch-connect.png` and `launch-connect.txt`
- `fork-launch.json`
- `contracts.txt`

Proof is the user-visible page plus the fork transaction receipt, not a passing unit test alone.

## Cleanup

```bash
node .cursor/skills/verify-okpad/scripts/control.mjs cleanup
```

Cleanup stops only the app and fork processes this run started. It does not delete the evidence directory.

## Helpers

`scripts/control.mjs` is the only helper. Commands: `doctor`, `launch`, `drive-launch`, `fork-launch`, `contracts`, `cleanup`.
