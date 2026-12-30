# OKPad V1.6 site and tooling migration

One command that switches the site and tools from the V1.5 contracts to the V1.6 contracts,
using the deployment JSON written by `scripts/v16/deploy-v16.mjs`.

```bash
# preview only
node scripts/v16-migrate/migrate-v16.mjs --deployment <v16-deploy.json> --e2e <live-e2e-results.json|dir> --dry-run

# apply, then run the offline suites
node scripts/v16-migrate/migrate-v16.mjs --deployment <v16-deploy.json> --e2e <live-e2e-results.json|dir> --test
```

`--e2e` is required for a real migration. Only a dry-run preview or a local rehearsal can omit it.
The report must explicitly identify a chain 196 mainnet run on the same deployment, include all three
launch modes and their transaction hashes, and have a consistent PASS summary with the final
net-spend check. An interrupted run must not be relabelled as PASS. These checks validate the
record's completeness; they do not independently verify its on-chain transactions.
The tokens launched by that run are added to `HIDDEN_EXPLORE_TOKENS` in `web/lib/config.ts` and
`HIDDEN_TEST_TOKENS` in `keeper/src/oracle.ts` and `scripts/verify-production.mjs`, and the size assertion in `web/lib/__tests__/hiddenExploreTokens.test.ts` is updated.

## What it changes

- `deployments/xlayer-196.json`: version `1.6`, the V1.6 contracts, deployment block, deployment
  transactions and `v16Deployments`. The V1.5 record is kept as `previousV1_5`.
- `deployments/xlayer-196-quotes.json`: `factory`.
- web: `lib/config.ts`, `lib/marketDataParsers.ts`, `components/SiteFooter.tsx`, `public/llms.txt`,
  `scripts/e2e-ui.mjs`, tests.
- sdk: `src/addresses.ts`, tests, README labels. cli: README. mcp: tests.
- indexer: `src/config.ts`, `src/handlers.ts`, `config.yaml`, README, tests.
- web and sdk: `LAUNCHPAD_TOKEN_CREATION_CODE`, taken from `launchpadTokenCreationCode` in the deployment JSON (see
  `scripts/token-creation-code.mjs`). Its SHA-256 is pinned in the manifest and checked in CI. A deployment JSON
  without it is refused, except with `--rehearsal`.
- keeper: fallback `DEFAULT_ADDRESSES` and `DEFAULT_START_BLOCK` in `src/config.ts`.
- `scripts/verify-production.mjs`.

Addresses keep the letter case of the text they replace (lowercase in the indexer, checksummed elsewhere).
The deployment block is replaced in both plain (`79809137`) and underscore (`79_809_137`) form.

## What it does not change

- `contracts/` is never edited. `VerifyMainnet196.s.sol`, `InspectFactory.s.sol` and `CollectFees.s.sol` read their
  addresses from `deployments/xlayer-196.json`, so they follow the switch. The audit lists any other script that still
  names a V1.5 address; `--include-contracts-scripts` updates those if wanted.
- `docs/` and root markdown (`README.md`, `SECURITY.md`, `ARCHITECTURE.md`) are not edited, because they
  also carry V1.5 transaction hashes, per-contract blocks and wording. They are listed at the end for a manual update.
- Historical records (`CHANGELOG.md`, `docs/V1_*_MAINNET_VERIFICATION.md`, review reports,
  `deployments/xlayer-196-live-tests.json`) are left alone.
- `web/lib/suites.ts` keeps the V1.5 addresses and deployment block, so tokens launched on V1.5 still show,
  trade and pay out after the switch. `scripts/check-manifests.mjs` checks them against the manifest.

## Safety

- Refuses a deployment that is not chain 196, not version 1.6.x, missing a contract, or a fork/sample
  (unless `--rehearsal`), and refuses e2e results from another deployment.
- Safe to rerun: a second run reports no changes.
- Never commits, pushes, merges, deploys or sends transactions.

## Rehearsal (Dec 29, 2026)

Run on a copy with the fork deployment `fork-v16-deploy-4.json` and fork e2e `fork-v16-full-5`:
35 files updated, audit clean outside `contracts/script/`, rerun changed nothing, manifest parity check passed.
Suites: manifests, cli, indexer, keeper and web unit passed. sdk (1) and mcp (3) failed only in live
read-only tests, because the fork addresses do not exist on live X Layer.
