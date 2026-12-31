# Testing and Benchmarks

All numbers below come from real command runs on this repository. Never hand-edit test counts or gas figures.

## Recorded Baseline

<!-- BEGIN:GENERATED_TEST_BASELINE -->
- **Commit:** `07da855` (V1.5 contracts)
- **Toolchain:** `forge 1.10.1` (`solc 0.8.33`, `evm_version = "cancun"`, `via_ir = true`, `optimizer_runs = 200`)
- **Command:** `cd contracts && forge test --no-match-path "*Fork*" --summary`
- **Result:** **301 passed, 0 failed, 0 skipped** across **32 test suites**.
<!-- END:GENERATED_TEST_BASELINE -->

## Commands

### Contracts (Foundry)

```bash
cd contracts
forge build
forge test --no-match-path "*Fork*" --summary
# Optional live X Layer Mainnet 196 fork suites:
forge test --match-path "*Fork*" --fork-url https://rpc.xlayer.tech
```

### Manifests, Address Tables, Links, and Risk Map

```bash
node scripts/check-evm-opcodes.mjs
node scripts/check-manifests.mjs
node scripts/sync-addresses.mjs --check
node scripts/check-docs-links.mjs
node scripts/security-evidence.mjs --check-map
```

### TypeScript Packages and Web App

```bash
cd sdk && npm ci && npm run typecheck && npm test
cd ../cli && npm ci && npm run typecheck && npm test
cd ../mcp && npm ci && npm run typecheck && npm test
cd ../indexer && npm ci && npm run typecheck && npm test
cd ../keeper && npm ci && npm run typecheck && npm test
cd ../web && npm ci && npm run typecheck && node --test test/*.test.mjs lib/__tests__/*.test.ts && npm run build
```

## Mainnet V1.6 Deployment Gas (Recorded On-Chain)

<!-- BEGIN:GENERATED_DEPLOY_GAS -->
Recorded from [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) (blocks `79,879,987` to `79,880,000`):

| Contract | Deploy Gas | Block |
| --- | --- | --- |
| `FeeRouter` | 5,466,087 | 79,879,987 |
| `LpLocker` | 3,471,864 | 79,879,990 |
| `LaunchpadTokenDeployer` | 1,217,586 | 79,879,992 |
| `DirectLaunchFactory` | 3,788,882 | 79,879,994 |
| `TaxRouter` | 1,161,694 | 79,879,998 |
| `HolderDividendFactory` + `HolderDividendPool` impl | 3,627,774 | 79,880,000 |
<!-- END:GENERATED_DEPLOY_GAS -->

Regenerate this page with `node scripts/sync-doc-metrics.mjs --write --forge-log <forge-summary.log>` after contract changes. CI checks the deployment gas table against `deployments/xlayer-196.json`.
