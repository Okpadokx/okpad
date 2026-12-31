# Burn Map scripts

| Script | What it does | Sends transactions |
| --- | --- | --- |
| `check-verifier.mjs` | Asks the ML-DSA-65 precompile about real signatures and compares the answers | Never |
| `deploy-burn-map.mjs` | Simulates the deployment of BurnMap and BurnMapCommand, or of CoinBurnerFactory with `--contracts coin-burner` | Only with `--broadcast`, and on a public RPC also `--allow-live` |
| `live-check.mjs` | Checks a deployment from two RPCs and writes a JSON report. Anyone can run it | Only a small tile purchase, and only with `--take-tile`, `--coin`, `--max-spend-okb` and `--allow-live` |
| `make-order-fixtures.mjs` | Writes the signed test orders for the contract tests | Never |

## Before a deployment

Use a normal clone with Foundry and Node 20 or newer:

```bash
git submodule update --init contracts/lib/forge-std contracts/lib/openzeppelin-contracts
npm --prefix web ci
node scripts/burn-map/check-verifier.mjs --rpc https://rpc.xlayer.tech
node scripts/burn-map/deploy-burn-map.mjs --commit <sha>
```

The check must end with "The verifier answers as BurnMapCommand expects." The last command is a simulation. Compare the printed factory, tax router, WOKB and SwapRouter02 addresses with [the contract list](../../docs/contracts.md).

## Deployment

Needs the owner's approval. Any wallet with a little OKB can deploy, and it gets no rights.

```bash
read -rs XLAYER_DEPLOYER_PRIVATE_KEY && export XLAYER_DEPLOYER_PRIVATE_KEY
node scripts/burn-map/deploy-burn-map.mjs --commit <sha> --broadcast --allow-live --max-spend-okb 0.001 --out <file outside the repository>
unset XLAYER_DEPLOYER_PRIVATE_KEY
```

- Sources come from the commit and libraries from the commits it pins, never from the working folder.
- It sends nothing if the precompile gives a wrong answer or the fees could pass the limit.
- It refuses to run if the output file exists or an earlier attempt did not finish.
- After the two transactions it compares the deployed code with the source and only then writes the output file. If it says that both contracts are on chain but the check did not pass, run the same command with `--finish` instead of `--broadcast --allow-live`. Do not deploy again.

## Checking a deployment again

```bash
node scripts/burn-map/live-check.mjs --deployment <file> --out <report.json>
```

It builds the contracts from the deployed commit and needs no key. Without the file, use `--map 0x... --command 0x... --commit <sha>`.

Publish the source from `contracts/` with `FOUNDRY_AUTO_DETECT_REMAPPINGS=false forge verify-contract <address> src/addons/BurnMap.sol:BurnMap --chain-id 196 --verifier sourcify --watch`, and the same for `src/addons/BurnMapCommand.sol:BurnMapCommand`. The setting keeps the metadata hash the same as in the deployment.
