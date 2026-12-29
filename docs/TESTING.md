# Testing & Verification Runbook

> **Historical V1.4 snapshot:** Suite descriptions below that mention staking, stakers, or treasury-only claims describe the V1.4 contracts. V1.5 replaces staking with automatic time-weighted holder dividends and makes treasury sweeps permissionless; see [`HOLDER_DIVIDENDS.md`](./HOLDER_DIVIDENDS.md).

OKPad ships with four independent verification layers: Foundry unit/fuzz/invariant suites, `@okpad/sdk` unit tests, offline ABI & manifest parity checks, and a live X Layer Mainnet `196` on-chain verifier.

## 1. Smart Contract Tests (Foundry)

```bash
cd contracts
forge build
forge test --no-match-path "*Fork*" -vv
```

### Verified Suites
- **`FeeRouterTest` (12 tests, including 1,000-run `uint96` zero-dust fuzz):** verifies exact 70/10/20 splits, reentrancy guards, reverting creator isolation, one-shot `mainToken` lock, and unauthorized caller reverts.
- **`FeeRouterInvariantTest` (128 runs, 8,192 calls, 0 reverts):** asserts fee conservation and balance coverage across randomized route/claim/spoof sequences.
- **`OKPadInvariantTest` (128 runs, 8,192 calls, 0 reverts):** full stateful protocol fuzzing across `DirectLaunchFactory`, `LpLocker`, `FeeRouter`, `TaxRouter`, and `LaunchpadToken`, asserting:
  1. `invariant_TotalFeeConservation`
  2. `invariant_LpLockerOwnsEveryLaunchedLpNft`
  3. `invariant_ExtraTaxNeverExceedsCap`
  4. `invariant_FixedTokenSupply`
- **`V1_2SecurityHardeningPassTest` (9 tests, including 4,000 fuzz runs):** covers `LaunchMath` extreme-decimal/ordering bounds, `FeeRouter` native+quote conservation & access control, `LpLocker` permanent-lock guards, `TaxRouter` tax/slippage conservation, and `HolderDividendPool` multi-staker proportionality & solvency.
- **`V1_2AllQuotesForkMatrixTest` (2 live fork tests, 88 launches):** launches all 29 live allowlisted quotes in both token orderings (`token < quote` and `token > quote`) plus all 3 presets on extreme-decimal quotes against the superseded live V1.2 contracts on X Layer `196`.
- Gas benchmarks are tracked in [`contracts/.gas-snapshot`](../contracts/.gas-snapshot).

### Fork Tests (against X Layer Mainnet 196 RPC)
```bash
cd contracts
forge test --match-path "*Fork*" --fork-url https://rpc.xlayer.tech -vv
```

## 2. TypeScript SDK Tests (`@okpad/sdk`)

```bash
cd sdk
npm ci
npm run typecheck
npm test
```

Validates EIP-55 address checksums, all 29 quote assets, exact 70/10/20 math (including live mainnet wei proofs), `sqrtPriceX96` roundtrips for 18- and 6-decimal quotes, launch parameter bounds, calldata encoding, and manifest parity.

## 3. Offline Manifest & Web ABI Parity

```bash
node scripts/check-manifests.mjs
cd web && npm ci && node scripts/check-abi.mjs && npm run build
```

## 4. Live X Layer Mainnet (`196`) On-Chain Verification

```bash
node scripts/verify-live-mainnet.mjs
```

Queries `https://rpc.xlayer.tech` directly (zero external dependencies) to confirm:
- Chain ID `196`
- Deployed bytecode on all 6 core contracts
- Locked wiring (`FeeRouter.wiringLocked`, `FeeRouter.taxRouterLocked`, `LpLocker.factory`)
- `tokenCount >= 1`, `allowedQuoteCount == 29`, `launchFeeOKB == 0.01 OKB`
- Every LP NFT launched by the previous V1.4 factory (including `#99915`) is owned by `LpLocker`

## 5. Live Mainnet Test Receipts

- **V1.4:** The `V14STD` verification launch is recorded in [`docs/V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md). The deployment transactions are in [`deployments/xlayer-196.json`](../deployments/xlayer-196.json).
- **V1.3 (superseded):** The `V13STD` and atomic `V13DIV` verification launches are recorded in [`docs/V1_3_MAINNET_VERIFICATION.md`](./V1_3_MAINNET_VERIFICATION.md).
- **V1.2 (superseded):** The `V12TEST` and `V12DIV` launches and all 21 verification transactions are recorded in [`docs/V1_2_MAINNET_VERIFICATION.md`](./V1_2_MAINNET_VERIFICATION.md).
- **Historical V1:** The six earlier launches (`OKTEST`, `OKTEST2`, `OKTAX1`, `OKTAX2`, `OKRECIP`, `OKTAX3`), with transaction hashes, pool addresses, LP NFT IDs, and fee splits, are archived in [`deployments/xlayer-196-live-tests.json`](../deployments/xlayer-196-live-tests.json).
