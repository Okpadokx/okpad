# OKPad Documentation

Use this index to find the right document for your role.

## Core Protocol

| Page | Who it is for | What it covers |
| --- | --- | --- |
| [Overview](./overview.md) | New readers and traders | How launches, pools, liquidity lock, and quote pairs work |
| [Contracts](./contracts.md) | Developers and reviewers | Live X Layer Mainnet (196) addresses, contract roles, and immutability |
| [Fees and Buybacks](./fees-and-buybacks.md) | Creators and token holders | Launch fee, 70/10/20 split, optional 0-5% tax, and automatic buyback-and-burn |
| [Holder Dividends](./dividends.md) | Creators and dividend token holders | Balance-time reward rounds (no staking), worked math example, and claiming |
| [Pair Coins](./pair-coins.md) | Owner, creators and reviewers | Pairing a new coin with another OKPad coin: rules, listing steps and risks. Off until the first coin is listed |
| [Burn Map](./burn-map.md) | Coin communities and developers | Map rules, war chests with ML-DSA-65 orders, and their limits |
| [Buy Back and Burn](./coin-burner.md) | Creators, holders and reviewers | A coin whose creator fees buy and burn it: rules, price limits and what can go wrong. Not deployed yet |
| [Admin Powers](./admin-powers.md) | Reviewers and operators | Every owner-only function, what the owner cannot do, and multisig migration steps |
| [Known Risks](./risks.md) | Everyone | Current protocol limits, operational assumptions, and code-level tradeoffs |

## Building and Operating

| Page | Who it is for | What it covers |
| --- | --- | --- |
| [Integrate](./integrate.md) | Integrators and AI agents | Building `@okpad/sdk`, `@okpad/cli`, and `@okpad/mcp` from source, plus the HTTP API |
| [Run the Bot](./run-the-bot.md) | Operators | Dividend keeper operation, gas wallet sizing, alerting, and permissionless fallback |
| [Deploy and Release](./deploy.md) | Maintainers | Mainnet deployment steps, Sourcify verification, and release policy |
| [V1.6 Go-Live and Rollback](./go-live-v1-6.md) | Owner and maintainers | Ordered go-live checklist, rollback runbook, and which steps only the owner can do |
| [Launch day: official token](./launch-day.md) | Owner and maintainers | Launch the official token, dry-run and lock `setAndLockMainToken`, set the site address, and verify |
| [Testing and Benchmarks](./testing.md) | Contributors and reviewers | Running tests, real test counts, and measured gas baselines |
| [V1.5 Mainnet Verification](./v1-5-mainnet-verification.md) | Reviewers | Recorded V1.5 deployment, end-to-end launch checks, and live buyback transactions. V1.5 tokens still trade on these contracts |

## Security

There has been **no independent third-party audit yet**.

| Page | What it covers |
| --- | --- |
| [Security Policy](../SECURITY.md) | Live scope, supported versions, and private bug reporting |
| [Threat Model](./security/threat-model.md) | Trust boundaries, attack vectors, and contract mitigations |
| [Risk-to-Test Map](./security/risk-to-test-map.md) | Mapping from threat-model items to Foundry test functions |
| [Incident Response](./incident-response.md) | What to do in the first 5, 15 and 60 minutes of a stolen key, hijacked site, exploit or fake token, with ready-to-post messages |
| [Internal Reviews](./security/internal-reviews.md) | Summary of internal engineering review rounds and findings |
| [Historical Security Report (V1.4 Snapshot)](./SECURITY_AUDIT_REPORT.md) | Preserved internal V1.4 verification snapshot |

## Incidents

| Page | What it covers |
| --- | --- |
| [Impersonation token "OkPad" (OKP), December 29, 2026](./incidents/2026-12-29-okp-impersonation.md) | A token launched by an outside creator wallet that used the OKPad name and official links, the on-chain record, and the impersonation rule |

## Archive

Superseded deployments (V1 through V1.4) and unlaunched V2 drafts live in [`docs/archive/`](./archive/).
