# Security Policy

This document describes the security properties, verified Mainnet `196` scope, and vulnerability disclosure process for OKPad. No external third-party audit is claimed. For full reproducible Foundry fuzz, invariant, coverage, and static-analysis results, see [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md) and [`docs/SECURITY_REVIEW.md`](./docs/SECURITY_REVIEW.md).

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest tagged release (`v1.4.0`) and `main` | Yes |
| `develop` (pre-release integration branch) | Yes, fixes land here first |
| Older releases (`v1.0.0` – `v1.3.0`) | No, please upgrade to the latest release |

Security fixes for the deployed V1 contracts on X Layer Mainnet `196` are handled according to what the deployed bytecode allows; deployed contracts cannot be upgraded in place.

## In-Scope Live Contracts — X Layer Mainnet (`196`)

All 6 deployed V1 core contracts are **Sourcify exact-match** verified (creation and runtime bytecode):

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x404d34F44eE7774d87b2de1F67553b3B94b756bc` | [Exact Match](https://repo.sourcify.dev/196/0x404d34F44eE7774d87b2de1F67553b3B94b756bc) |
| `FeeRouter` | `0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A` | [Exact Match](https://repo.sourcify.dev/196/0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A) |
| `LpLocker` | `0xF843eB7764B600ed269A7268eAAf5148449ABa79` | [Exact Match](https://repo.sourcify.dev/196/0xF843eB7764B600ed269A7268eAAf5148449ABa79) |
| `TaxRouter` | `0x9916b85f6fcf412290fBc3Fd3262d510727da922` | [Exact Match](https://repo.sourcify.dev/196/0x9916b85f6fcf412290fBc3Fd3262d510727da922) |
| `HolderDividendFactory` | `0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675` | [Exact Match](https://repo.sourcify.dev/196/0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675) |
| `HolderDividendPool` (impl) | `0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC` | [Exact Match](https://repo.sourcify.dev/196/0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC) |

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

Reproduced on Dec 28, 2026 with Foundry `1.10.1` / Solc `0.8.33`:
- `forge test --fuzz-runs 2000`: **97 passed, 0 failed, 0 skipped** across 16 suites (including 17 live X Layer Mainnet `196` fork tests, 12,000 stateless fuzz inputs, and 32,768 randomized invariant calls with 0 reverts).
- `forge coverage --ir-minimum --report summary`: 80%–100% line coverage across all core `contracts/src/` files.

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
