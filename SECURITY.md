# Security Policy

This document describes the security properties, verified Mainnet `196` scope, and vulnerability disclosure process for OKPad.

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest tagged release and `main` | Yes |
| `develop` (pre-release integration branch) | Yes, fixes land here first |
| Older releases (superseded V1 and V1.1 deployments) | No, please upgrade to the latest release |

Security fixes for the deployed V1.4 contracts on X Layer Mainnet `196` are handled according to what the deployed bytecode allows; deployed contracts are immutable and cannot be upgraded in place.

## In-Scope Live Contracts — X Layer Mainnet (`196`, V1.3)

All 6 deployed V1.3 core contracts are **Sourcify exact-match** verified (creation and runtime bytecode):

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0xB168b75fb978f0133A414F75a351142eF78Af874` | [Exact Match](https://repo.sourcify.dev/196/0xB168b75fb978f0133A414F75a351142eF78Af874) |
| `FeeRouter` | `0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8` | [Exact Match](https://repo.sourcify.dev/196/0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8) |
| `LpLocker` | `0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb` | [Exact Match](https://repo.sourcify.dev/196/0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb) |
| `TaxRouter` | `0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E` | [Exact Match](https://repo.sourcify.dev/196/0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E) |
| `HolderDividendFactory` | `0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca` | [Exact Match](https://repo.sourcify.dev/196/0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca) |
| `HolderDividendPool` (impl) | `0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E` | [Exact Match](https://repo.sourcify.dev/196/0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E) |

Also in scope (source-only, not yet deployed to Mainnet):
- `contracts/src/v2/OKPadV2Hook.sol` and `contracts/src/v2/OKPadV2Factory.sol`
- `sdk/`, `mcp/`, and `web/`

## Core Security Properties

- **Token (`LaunchpadToken`):** Fixed `1,000,000,000` supply (`MAX_SUPPLY`), no mint authority, no pause, and no transfer tax. Freely transferable from block 1.
- **Permanent Liquidity Lock (`LpLocker`):** Every launch LP NFT is minted directly to `LpLocker`, which has no withdrawal, decrease-liquidity, rescue, or NFT transfer path. `factoryLocked == true`.
- **Exact Fee Routing (`FeeRouter`):** Splits fees `70%` creator / `10%` treasury / `20%` buyback & burn with floor-division remainder assigned to the creator so zero wei are lost. Pull-based claims use CEI + `nonReentrant`.
- **Immutable Wiring & Main Token Lock:** `setWiring`, `setTaxRouter`, and `setAndLockMainToken` are owner-only and one-shot. `mainToken` is currently unset (`0x0`, `mainTokenLocked == false`).
- **Capped Immutable Launch Tax (`TaxRouter`):** Optional, set once at launch, immutable afterwards, and hard-capped at `5%` (`500` bps).
- **Binary Holder Dividends (`HolderDividendFactory` / `HolderDividendPool`):** Creators can route 100% of their 70% creator share to token stakers via a deterministic CREATE2 clone. The implementation contract is locked against initialization in its constructor, and `lastStakeBlock` prevents same-block flash-loan unstaking.
- **Web App (`web/`):** Sets CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and restrictive `Permissions-Policy`. The RPC proxy forwards only read-only JSON-RPC methods; transactions are signed strictly in the user's wallet.

## Automated Verification

Reproduced on the V1.3 release branch `fix/v13-contracts` with Foundry / Solc `0.8.33` (full breakdown in [`docs/AUDIT_READINESS_REPORT.md`](./docs/AUDIT_READINESS_REPORT.md)):
- `forge test --no-match-path "*Fork*" --summary`: **229 passed, 0 failed, 0 skipped** across **26** test suites (including 7 stateful invariant suites and 22 stateless fuzz tests at 1,000 runs each). `forge test --summary` including fork suites: **261 passed, 0 failed, 0 skipped** across **35** suites.
- Live X Layer Mainnet `196` fork suites (`*Fork*.t.sol`): **32** fork tests across **9** suites.
- JS/TS workspaces (`@okpad/sdk`, `@okpad/cli`, `@okpad/mcp`, `@okpad/indexer`, `web` unit tests): **235 passed, 1 skipped (optional live CLI RPC), 0 failed**, plus manifest/ABI parity (`node scripts/check-manifests.mjs`).

## Responsible Disclosure

Do **not** open a public GitHub issue for a suspected security vulnerability.

Report security issues privately via:
- **GitHub Security Advisories:** Use the repository's **Security → Advisories → Report a vulnerability** tab on `Okpadokx/okpad`.
- **X (Direct Message):** [@okpadfamily](https://x.com/okpadfamily)

Please include:
1. Affected contract address, file path, or endpoint
2. Clear reproduction steps or a Foundry PoC test
3. Potential impact and any suggested remediation

We acknowledge reports promptly and coordinate fixes and disclosure timelines with researchers.
