## Summary

<!-- Briefly describe the change and why it is needed. Link related issues with "Closes #123". -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation
- [ ] CI / tooling
- [ ] Refactor (no behavior change)

## Target Branch

- [ ] Targets `develop` (or `main` only for a tagged release PR from `develop`)

## Verification Checklist

- [ ] `git submodule update --init --recursive` has been run
- [ ] `cd contracts && forge test --no-match-path "*Fork*" -vv` passes
- [ ] `cd sdk && npm run typecheck && npm test` passes
- [ ] `cd cli && npm test` passes (if `cli/` changed)
- [ ] `cd mcp && npm test` passes
- [ ] `node scripts/check-manifests.mjs` passes
- [ ] `cd web && npm run typecheck && node scripts/check-abi.mjs && npm run build` passes
- [ ] All GitHub Actions checks (`CI`, `Security`, and `Independent review` on pull requests to `main`) are green on this PR
- [ ] No private keys, secrets, or unverified contract addresses added
- [ ] Deployed V1 Mainnet `196` contract sources are unchanged, or a new deployment is explicitly coordinated
- [ ] `CHANGELOG.md` updated under **Unreleased** for user-facing changes
