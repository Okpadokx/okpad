# Contributing to OKPad

Contributions to OKPad contracts, `@okpad/sdk`, verification scripts, docs, and the web interface are welcome.

## Development Workflow

1. Fork the repository and create a focused feature or fix branch from `main`.
2. Keep changes scoped and well-tested:
   - **Contracts (`contracts/`):**
     ```bash
     cd contracts
     forge build
     forge test --no-match-path "*Fork*" -vv
     ```
   - **SDK (`sdk/`):**
     ```bash
     cd sdk
     npm ci
     npm run typecheck
     npm test
     ```
   - **Web (`web/`):**
     ```bash
     cd web
     npm ci
     node scripts/check-abi.mjs
     npm run build
     ```
   - **Manifest & Address Parity:**
     ```bash
     node scripts/check-manifests.mjs
     ```
3. Never commit private keys, `.env` files, or unverified addresses.
4. Open a pull request using the PR template and ensure all 4 GitHub Actions CI jobs (`contracts`, `sdk`, `web`, `verify`) pass.

## Security Issues

Do not open public GitHub issues for security vulnerabilities. Follow [`SECURITY.md`](./SECURITY.md).
