# Contributing to OKPad

Thanks for your interest in OKPad. Contributions to the contracts, `@okpad/sdk`, `@okpad/cli`, `@okpad/mcp`, verification scripts, docs, and the web interface are welcome.

By participating, you agree to follow the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Ways to Contribute

- **Report a bug** with the [bug report form](https://github.com/Okpadokx/okpad/issues/new?template=bug_report.yml), including steps to reproduce.
- **Propose a feature** with the [feature request form](https://github.com/Okpadokx/okpad/issues/new?template=feature_request.yml).
- **Improve docs** in [`docs/`](./docs) or package READMEs.
- **Report a security issue privately.** Do not open a public issue; follow [`SECURITY.md`](./SECURITY.md).

## Branching & Release Model

OKPad uses a protected branch workflow:

```text
feature/* (or fix/*, docs/*, chore/*) ──▶ develop ──▶ main (tagged release)
```

- Always branch off the latest `develop` (never commit directly to `main`).
- Open pull requests targeting `develop`. Automated Dependabot pull requests also target `develop` (see [`.github/dependabot.yml`](./.github/dependabot.yml)).
- Publish one release per real milestone (contract deployment or major app/SDK change). Each release note lists what changed, live contract addresses, breaking changes, and known issues.
- Leave old releases and git history intact. Never backdate releases.
- `main` is protected against force-pushes and deletions and requires the `CI` status checks below to pass, plus **Independent review** on pull requests to `main`.

## Required CI Checks

Every pull request runs the GitHub Actions workflows in [`.github/workflows/`](./.github/workflows).

**`CI`** ([`ci.yml`](./.github/workflows/ci.yml)), required on `main`:

1. `Contracts (Foundry)`
2. `SDK (@okpad/sdk)` (includes `@okpad/mcp`)
3. `Web (Next.js)`
4. `Manifest & ABI Integrity`

The `Web (Next.js)` job typechecks the app, runs the web unit tests, checks ABIs, and builds.

**`Production gate`** ([`production-gate.yml`](./.github/workflows/production-gate.yml)), for pull requests to `main`:

1. `Independent review` — a reviewer that did not write the branch runs the change and posts one review with evidence. Use [`.cursor/skills/verify-okpad/SKILL.md`](./.cursor/skills/verify-okpad/SKILL.md) where the site or a launch is in scope.

**`Security`** ([`security.yml`](./.github/workflows/security.yml)):

1. `Fuzz & Invariant Suite`
2. `Contract Sizes (EIP-170)`
3. `Static Security Guard`
4. `Dependency Audit (npm)`
5. `Slither Static Analysis`
6. `Mainnet 196 On-Chain Verifier`

## Local Setup & Verification Commands

Requirements: [Foundry](https://getfoundry.sh) and Node.js (see [`.nvmrc`](./.nvmrc)).

Clone with submodules, or initialize them after cloning:

```bash
git clone --recurse-submodules https://github.com/Okpadokx/okpad.git
cd okpad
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
- **SDK, CLI & Agent MCP (`sdk/`, `cli/`, `mcp/`):**
  ```bash
  cd sdk && npm ci && npm run typecheck && npm test
  cd ../cli && npm ci && npm test
  cd ../mcp && npm ci && npm test
  ```
- **Web App (`web/`):**
  ```bash
  cd web && npm ci && npm run typecheck && node scripts/check-abi.mjs && npm run build
  ```
- **Manifest & Address Parity:**
  ```bash
  node scripts/check-manifests.mjs
  ```

The [`Makefile`](./Makefile) wraps the common checks (`make test`, `make build-web`, `make verify-manifests`).

## Pull Request Guidelines

- Keep pull requests focused and scoped to one feature, fix, or documentation update.
- Use a clear, conventional title, for example `fix(web): ...`, `feat(sdk): ...`, or `docs: ...`.
- Fill in the pull request template, including the verification checklist.
- Add user-facing changes to the **Unreleased** section of [`CHANGELOG.md`](./CHANGELOG.md).
- Never commit private keys, `.env` files, secrets, or unverified contract addresses.
- Do not modify deployed V1 or V1.1 contract source files unless explicitly coordinating a new deployment. Deployed contracts are immutable; changes to contract source apply on-chain only after a new deployment.
- Make sure every CI and Security check is green before requesting review.

## Commit Sign-off

Sign off commits with `git commit -s` to certify that you have the right to submit the work under the repository's [MIT License](./LICENSE).

## Security Issues

Do not open public GitHub issues for security vulnerabilities. Follow [`SECURITY.md`](./SECURITY.md).
