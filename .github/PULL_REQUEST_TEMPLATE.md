## Summary
Briefly describe the change and why it is needed.

## Checklist
- [ ] `cd contracts && forge test --no-match-path "*Fork*" -vv` passes
- [ ] `cd sdk && npm run typecheck && npm test` passes
- [ ] `node scripts/check-manifests.mjs` passes
- [ ] `cd web && node scripts/check-abi.mjs && npm run build` passes
- [ ] No private keys, secrets, or unverified addresses added
