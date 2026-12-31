# Deploy and Release

## Prerequisites

- Foundry (tested with `forge 1.10.1`; pin the toolchain version in CI)
- Node.js 20+
- X Layer Mainnet (`196`) RPC URL (`https://rpc.xlayer.tech`)

## Build and Pre-Deploy Checks

```bash
cd contracts
forge build
forge test --no-match-path "*Fork*"
cd ..
node scripts/check-evm-opcodes.mjs
node scripts/check-manifests.mjs
node scripts/sync-addresses.mjs --check
node scripts/check-docs-links.mjs
```

## Mainnet Deployment Workflow

Deployment scripts live in [`contracts/script/`](../contracts/script/).

1. Dry-run the deployment script against a local fork of X Layer Mainnet (`196`) before broadcasting.
2. Broadcast the deployment with a funded deployer key (never commit or print private keys).
3. Verify all deployed contracts on Sourcify (`https://repo.sourcify.dev/196/<address>`).
4. Update [`deployments/xlayer-196.json`](../deployments/xlayer-196.json), then regenerate address tables and ABIs:

```bash
npm run export-abis
npm run sync:addresses
npm run verify:manifests
```

5. Run live mainnet verification (`npm run verify:mainnet`) and record transaction hashes in a verification doc (example: [V1.5 Mainnet Verification](./v1-5-mainnet-verification.md)).

## Website deploys

The live site is built from `main`. A pull request can get a preview deployment. Production follows `main` after the required checks pass: contract tests, the other package tests, the web typecheck and build, and an independent review of that commit. Contract deploys to X Layer stay a manual owner step. CI never broadcasts them.

## Release Policy

- Publish **one GitHub Release per real milestone** (contract deployment or major app/SDK milestone).
- Every release note includes: what changed, live contract addresses, breaking changes, and known issues.
- Leave old releases and git history intact. Never backdate releases or rewrite published tags.
