# Security Policy

There has been **no independent third-party audit yet**. All security reviews in this repository are internal engineering reviews and automated tests.

## Supported Versions

| Version | Status |
| --- | --- |
| Live V1.6 deployment (`main` / `develop`) | Supported |
| V1.5 deployment, for tokens already launched on it | Supported |
| Superseded V1.0 - V1.4 deployments | Not supported (immutable legacy deployments) |

Deployed contracts on X Layer Mainnet (`196`) are immutable and have no proxy or upgrade admin. Contract fixes require deploying a new version.

## In-Scope Live Contracts (X Layer Mainnet 196, V1.6)

Generated from [`deployments/xlayer-196.json`](./deployments/xlayer-196.json):

<!-- BEGIN:GENERATED_ADDRESSES -->
| Contract | Address | Explorer | Sourcify |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe) | [Verified](https://repo.sourcify.dev/196/0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe) |
| `FeeRouter` | `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x8F8C14014d215aD892454F93cfbb925073b1B8cF) | [Verified](https://repo.sourcify.dev/196/0x8F8C14014d215aD892454F93cfbb925073b1B8cF) |
| `LpLocker` | `0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64) | [Verified](https://repo.sourcify.dev/196/0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64) |
| `TaxRouter` | `0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D) | [Verified](https://repo.sourcify.dev/196/0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D) |
| `LaunchpadTokenDeployer` | `0x04dC30216042379926887F1B29beFF071c891233` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x04dC30216042379926887F1B29beFF071c891233) | [Verified](https://repo.sourcify.dev/196/0x04dC30216042379926887F1B29beFF071c891233) |
| `HolderDividendFactory` | `0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7) | [Verified](https://repo.sourcify.dev/196/0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7) |
| `HolderDividendPool (impl)` | `0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173) | [Verified](https://repo.sourcify.dev/196/0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173) |
<!-- END:GENERATED_ADDRESSES -->

The [V1.5 contracts](./docs/contracts.md#earlier-version-v15) are in scope too, because their tokens still trade, earn and pay dividends.

- **Platform Treasury (immutable in `FeeRouter`):** `0x3679a78B588e75877017875Da74ea62ea966239A`
- **Holder Dividends (V1.5 and V1.6):** Automatic balance-time rounds tracked on `LaunchpadToken` transfers; there is **no staking**.
- **Buybacks (V1.5 and V1.6):** Permissionless, TWAP-guarded `pokeBuyback()` and `convertQuoteToBuyback(address)` in `FeeRouter` once `mainToken` is locked. There is no `buybackExecutor`.

## Reporting a Vulnerability

Report security issues privately through GitHub:

- **Private disclosure:** [Open a GitHub Security Advisory](https://github.com/Okpadokx/okpad/security/advisories/new)

Do not open a public GitHub issue or post exploit details in public channels.

Include in your report:

1. Affected contract address, file, and function.
2. Step-by-step reproduction (a Foundry test in `contracts/test/` is preferred).
3. Impact assessment (funds at risk, griefing, or accounting drift).

## Supply Chain Checks

- Every address in the shipped code must match [`.github/signed-off-addresses.json`](./.github/signed-off-addresses.json), or CI fails.
- CI builds the commit named in that file and compares it with the bytecode on X Layer, byte for byte.
- GitHub Actions are pinned to commit hashes. npm packages come from the npm registry only, with hashes, and install without running their scripts.
- The job that holds the keeper key can only read this repository. A separate job without the key saves its state.

## Security Documentation

- [Account and Repository Hardening Checklist](./docs/security/github-hardening.md)
- [Threat Model](./docs/security/threat-model.md)
- [Risk-to-Test Map](./docs/security/risk-to-test-map.md)
- [Internal Reviews](./docs/security/internal-reviews.md)
- [Admin Powers](./docs/admin-powers.md)
- [Known Risks](./docs/risks.md)
- [Historical V1.4 Internal Security Report](./docs/SECURITY_AUDIT_REPORT.md)
