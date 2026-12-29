# Contract ABIs

JSON ABIs exported from the Foundry artifacts of the deployed V1.5 contracts:

- `DirectLaunchFactory.json`
- `FeeRouter.json`
- `LpLocker.json`
- `TaxRouter.json`
- `LaunchpadToken.json`

Regenerate after `forge build`:

```bash
node scripts/export-abis.mjs
```

`node scripts/export-abis.mjs --check` verifies that every function and event in `sdk/src/abis.ts` exists on the compiled ABI with the same input types. The SDK ABI is a client subset, so compiled-only entries are expected.
