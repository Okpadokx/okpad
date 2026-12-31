# OKPad V1.6 deploy and live-test tooling

Files in this folder only. Nothing here deploys or sends transactions unless explicitly told to.

## deploy-v16.mjs

Adapted from the V1.5 deploy script. It builds an explicit commit of a repo (default: this repo)
in a temporary detached worktree and runs contracts/script/DeployMainnet.s.sol.

- Default mode is simulation: forge runs without --broadcast, nothing is sent, no manifest is written.
- --broadcast sends transactions. Against a non-local RPC it also needs --allow-live.
- The deployer key is read only from XLAYER_DEPLOYER_PRIVATE_KEY and is never printed.
- Output defaults to /workspace/okpad-v16-tools/okpad-v16-deploy.json, a separate V1.6 file in the
  same schema as the V1.5 deployment JSON.
- An interrupted broadcast is kept in <out>.broadcast and continues with --resume, using the same commit and
  deployer. If the run stopped before sending anything, the next run (with or without --resume) starts over.
- <out>.broadcast is readable only by you and ignored by git. Its cache part holds the RPC URL, which can contain
  an API key; it is deleted when the deployment file is written.
- The deployment file records launchpadTokenCreationCode after finding it in the deployed LaunchpadTokenDeployer.
  The migration needs it for custom token addresses.

~~~bash
# simulation on a local fork
node scripts/v16/deploy-v16.mjs --commit <v1.6-sha> --rpc http://127.0.0.1:18556

# local fork deployment (rehearsal)
node scripts/v16/deploy-v16.mjs --commit <v1.6-sha> --rpc http://127.0.0.1:18556 --broadcast --skip-sourcify \
  --out /workspace/okpad-v16-tools/fork-v16-deploy.json

# live deployment, only after approval
node scripts/v16/deploy-v16.mjs --commit <v1.6-sha> --rpc https://xlayerrpc.okx.com --broadcast --allow-live
~~~

## v16-live-e2e.mjs

Adapted from the V1.5 live e2e script. Same options, plus:

- --allow-live: required before it sends any transaction to a non-local RPC.
- --require-v16: fail, instead of warn, when a V1.6 feature is missing on the target.

Fixes and additions:

- Revert reasons: revert data is read from the whole viem error chain and, if missing, from a raw
  eth_call, then decoded by selector. This fixes the 8 V1.5 expected-revert checks that failed with
  "Execution reverted for an unknown reason".
- Gas: every transaction uses gas = max(requested limit, estimate x 1.5 + 30000).
- V1.6 checks: LAUNCH_OBSERVATION_CARDINALITY is 300 and each launched pool has
  observationCardinalityNext >= 300; two-step ownership on DirectLaunchFactory, FeeRouter, LpLocker,
  LaunchpadTokenDeployer and HolderDividendFactory; MAX_LAUNCH_FEE_OKB and LaunchFeeTooHigh;
  creator authorization for swapPendingTokenFees on dividend tokens. On a local fork with
  --allow-time-travel it also parks fees on a fresh dividend token and has the creator clear them
  in two chunks.
- Final net-spend assertion still runs if the leftover sweep stops. The recorded step-10 window
  can be rebuilt with `node scripts/v16/v16-spend-check.mjs --fixture scripts/test/fixtures/v16-step10-spend.json`.
  Add `--rpc https://rpc.xlayer.tech` to re-read balances and receipts. The check is read-only.

viem is loaded from V16_VIEM_DIR, or from sdk/node_modules, web/node_modules, or the V1.5 e2e
vendor folder. Keys come from DEPLOYER_PRIVATE_KEY, USER_PRIVATE_KEY / --user-key-file, and
KEEPER_PRIVATE_KEY / --keeper-key-file.

~~~bash
node scripts/v16/v16-live-e2e.mjs --deployment <v16-deploy.json> --rpc http://127.0.0.1:18556 \
  --allow-time-travel --require-v16 --out /workspace/okpad-v16-tools/e2e/fork-run
~~~

Parked-fee checks and the new behaviour in commit c77c1cc (7e06746):

- swapPendingTokenFees can fill partially: it passes a TWAP-derived sqrtPriceLimitX96 and leaves the
  unspent remainder parked. The chunk checks now read the spent amount from PendingTokenFeesSwapped and
  require pendingTokenFees to drop by exactly that amount, with 0 < spent <= requested. The remaining
  parked fees are cleared in a bounded loop that must reach 0, and every call must make progress.
- 24 h streaming: after the creator clears parked fees on a dividend token, the checks confirm the
  dividend pool is tagged (pendingParkedNotification) with exactly the 70% creator share, that
  notifyParkedRelease from anyone but LpLocker reverts OnlyLpLocker, that the next syncRewards queues
  that amount into streamedReserve (ParkedReleaseQueued) with streamEnd = now + 24 h and does not add it
  to undistributed, that about half has streamed after 12 h, and that the reserve is 0 after 24 h.
- Partial fill: on a local fork with --allow-time-travel, a separate scenario builds a larger parked
  backlog, pushes spot a few percent below the TWAP, and checks that one creator call fills only part
  and leaves the rest parked, with the exact split and only the filled part tagged for streaming. It
  runs inside an anvil snapshot that is reverted afterwards.

deploy-v16.mjs build options: V16_PREBUILT_CONTRACTS=<checkout of the same commit> seeds the temporary
worktree with existing Foundry artifacts to avoid a full via-IR rebuild; V16_FORGE_THREADS limits
forge build threads.

## pair-coin.mjs

Checks an OKPad coin and lets new coins be paired with it, on V1.6 only. Read only unless `--execute` is given. Rules and
steps: [docs/pair-coins.md](../../docs/pair-coins.md).

## MULTISIG.md

Steps to move V1.6 ownership to a Safe plus TimelockController. Rehearsed on a local X Layer fork on
Dec 29, 2026 against commit 7e06746: Safe 1.4.1 created through the canonical factory, timelock
deployed, transferOwnership on all five contracts, Safe-scheduled acceptOwnership, execution after the
24 h delay. All five ended owned by the timelock.

## Safe ownership rehearsal (anvil fork only)

`transfer-ownership-to-safe.mjs` moves every ownable V1.5 and V1.6 contract from
the deployer in `deployments/xlayer-196.json` to a Safe address passed as an argument.
It runs only against a local anvil fork of chain 196. It refuses live RPC hosts.
On two-step contracts it also impersonates the Safe and calls `acceptOwnership()`.
Before sending any fork transaction, the script checks every target's owner and pending owner. It stops if any target has an unexpected owner or pending owner. A later transaction failure can still leave the local fork partially transferred.

`check-ownership-safe.mjs` is read-only. It passes only when all ten contracts report that Safe as `owner()`.

```bash
# local fork
anvil --fork-url https://rpc.xlayer.tech --fork-block-number 79935374 --chain-id 196 --port 18556
node scripts/v16/transfer-ownership-to-safe.mjs <SAFE> --rpc http://127.0.0.1:18556
node scripts/v16/check-ownership-safe.mjs <SAFE> --rpc http://127.0.0.1:18556

# full rehearsal: start the fork, create a 2-of-3 Safe, transfer, check, confirm live owners unchanged
# The fork is pinned to block 79935374, the last block where all ten contracts were still owned by the deployer.
scripts/rehearsal/safe-ownership-anvil.sh
```
