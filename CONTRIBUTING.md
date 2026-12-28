# Contributing to OKPad

Contributions to OKPad contracts, `@okpad/sdk`, `@okpad/mcp`, verification scripts, docs, and the web interface are welcome.

## Branching & Release Model

OKPad uses a protected branch workflow:

```text
feature/* (or fix/*, docs/*, chore/*) ──▶ develop ──▶ main (tagged release)
```

- Always branch off the latest `develop` (never commit directly to `main`).
- Open pull requests targeting `develop`.
- Releases merge `develop` into `main` via a reviewed pull request and are tagged with semantic versions (`vX.Y.Z`).
- `main` is protected against force-pushes and deletions and requires all 4 CI status checks to pass.

## Required CI Checks

Every pull request must pass all 4 GitHub Actions workflows defined in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

1. `Contracts (Foundry)`
2. `SDK (@okpad/sdk)` (includes `@okpad/mcp`)
3. `Web (Next.js)`
4. `Manifest & ABI Integrity`

## Local Setup & Verification Commands

First, initialize the Foundry git submodules:

```bash
git submodule update --init --recursive
```

Then run the checks for the areas you touch:

- **Contracts (`contracts/`):**
  ```bash
  cd contracts
  forge build --sizes
  forge test --no-match-path "*Fork*" -vv
  # Optional full suite with Mainnet 196 fork & high fuzz count:
  forge test --fuzz-runs 1000
  forge coverage --ir-minimum --report summary
  ```
- **SDK & Agent MCP (`sdk/`, `mcp/`):**
  ```bash
  cd sdk && npm ci && npm run typecheck && npm test
  cd ../mcp && npm ci && npm test
  ```
- **Web App (`web/`):**
  ```bash
  cd web && npm ci && node scripts/check-abi.mjs && npm run build
  ```
- **Manifest & Address Parity:**
  ```bash
  node scripts/check-manifests.mjs
  ```

## Guidelines

- Keep pull requests focused and scoped to one feature, fix, or documentation update.
- Never commit private keys, `.env` files, secrets, or unverified contract addresses.
- Do not modify deployed V1 contract source files unless explicitly coordinating a new deployment.
- Use the repository PR template when opening a pull request.

## Security Issues

Do not open public GitHub issues for security vulnerabilities. Follow [`SECURITY.md`](./SECURITY.md).
