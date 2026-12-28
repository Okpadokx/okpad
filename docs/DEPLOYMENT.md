# X Layer Mainnet (196) Deployment Runbook

## Prerequisites
- Foundry (`forge`, `cast`) installed
- Deployer funded with OKB on X Layer Mainnet (`196`)
- Environment variables: `PRIVATE_KEY` and `PLATFORM_TREASURY`

## 1. Deploy Core Contracts & Configure 15 Quotes
```bash
cd contracts
PRIVATE_KEY=<deployer_key> PLATFORM_TREASURY=<treasury_address> \
  forge script script/DeployMainnet.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast
```

`DeployMainnet.s.sol` executes atomically:
1. Deploys `FeeRouter`, `LpLocker`, `DirectLaunchFactory`, `TaxRouter`.
2. Calls `LpLocker.setFactory(factory)` (one-shot).
3. Calls `FeeRouter.setWiring(factory, locker)` (one-shot).
4. Calls `FeeRouter.setTaxRouter(taxRouter)` (one-shot).
5. Configures `USDC` and all 13 Backed xStocks on `DirectLaunchFactory` alongside native `WOKB`.

## 2. Post-Deploy Verification Checklist
Run the automated on-chain verifier immediately after broadcast:

```bash
node scripts/verify-live-mainnet.mjs
```

Confirm:
- [ ] All 4 contract addresses have non-empty bytecode on Chain `196`.
- [ ] `FeeRouter.wiringLocked() == true` and `FeeRouter.taxRouterLocked() == true`.
- [ ] `LpLocker.factory() == DirectLaunchFactory`.
- [ ] `DirectLaunchFactory.allowedQuoteCount() == 15`.
- [ ] `DirectLaunchFactory.launchFeeOKB() == 0.01 OKB`.
- [ ] `FeeRouter.mainToken() == address(0)` and `mainTokenLocked() == false` until the platform token is explicitly launched and locked.
- [ ] Manifests (`deployments/xlayer-196.json`), SDK (`sdk/src/addresses.ts`), and web config (`web/lib/config.ts`) pass `node scripts/check-manifests.mjs`.
