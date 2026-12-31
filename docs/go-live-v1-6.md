# V1.6 Go-Live and Rollback

How to switch OKPad from the V1.5 contracts to V1.6, and how to go back. Do the steps in order and stop at the first one that fails.

**OWNER** marks a step only the project owner can do: it needs the owner wallet, spends OKB, or changes a production account. Everything else is preparation or a read-only check.

Two facts to keep in mind:

- Contracts cannot be undeployed. A rollback moves the site and new launches back to V1.5. Tokens already launched on V1.6 keep trading, their liquidity stays locked, and holders can still claim.
- V1.6 accepts launches from anyone as soon as it is deployed, even before the site shows it.

## Go live

### Prepare

- [ ] **1. Freeze the release.** Pick the V1.6 commit. CI must be green on it, and nobody edits the contracts after this.
- [ ] **2. Check the site shows both suites.** Tokens launched on V1.5 must still be listed and tradable after the switch. If the site can only show one suite, do not go live yet.
- [ ] **3. Rehearse.** Run the deploy script without `--broadcast`. It simulates and sends nothing. It reads the deployer key from `XLAYER_DEPLOYER_PRIVATE_KEY`, so this is an owner step on the real network. Anyone can rehearse on a local fork with a test key.
- [ ] **4. OWNER: clear old address settings.** These override the repository and would keep parts of the system on V1.5:
  - Vercel environment variables: `NEXT_PUBLIC_LAUNCHPAD_ADDRESS`, `NEXT_PUBLIC_LAUNCHPAD_TOKEN_DEPLOYER`, `NEXT_PUBLIC_FEE_ROUTER_ADDRESS`, `NEXT_PUBLIC_LP_LOCKER_ADDRESS`, `NEXT_PUBLIC_TAX_ROUTER_ADDRESS`, `NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS`, `NEXT_PUBLIC_DEPLOY_BLOCK`.
  - GitHub Actions variables: `KEEPER_FACTORY`, `KEEPER_LP_LOCKER`, `KEEPER_FEE_ROUTER`, `KEEPER_DIVIDEND_FACTORY`, `KEEPER_TAX_ROUTER`, `KEEPER_SWAP_ROUTER`, `KEEPER_START_BLOCK`. The scheduled bot no longer reads these, so this is only tidying up.
- [ ] **5. OWNER: get the bot ready.** The bot change that serves V1.5 and V1.6 (pull request #115) must be merged first. Without it, V1.5 holders stop getting automatic payouts after the switch. In GitHub, set the secrets `KEEPER_ALERT_WEBHOOK_URL` and `KEEPER_HEARTBEAT_URL`, and check that `OKPAD_KEEPER_PRIVATE_KEY` is available to the `keeper` environment.
- [ ] **6. Write down the way back.** Note the current production deployment's URL in Vercel and the current `main` commit.

### Deploy and test the contracts

- [ ] **7. OWNER: deploy.** Use a private folder outside the repository for `--out`.

  ```bash
  node scripts/v16/deploy-v16.mjs --commit <v1.6-sha> --rpc https://xlayerrpc.okx.com \
    --out <private-folder>/okpad-v16-deploy.json --broadcast --allow-live
  ```

  If it stops, read its last message. "Nothing was sent" means run the same command again. "Transactions may have been sent" means run the same command with `--resume` added. Never delete the `.broadcast` folder to get past an error.
- [ ] **8. Save the result in the repository** as `deployments/xlayer-196-v1-6.json`, and merge it in its own pull request. A rollback needs this file, so it must not be part of the switch. CI stays red until the new addresses are signed off, so do that in the same pull request:

  1. **OWNER:** compare every address in the file with the output of step 7, and open each one on the explorer.
  2. Run `node scripts/ci/address-guard.mjs --write` and commit `.github/signed-off-addresses.json`.
- [ ] **9. Check the new contracts** (read-only):

  ```bash
  cd contracts
  DEPLOYMENT_MANIFEST=../deployments/xlayer-196-v1-6.json \
    forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech
  ```

  It must end with `VerifyMainnet196 passed`.
- [ ] **10. OWNER: run the live test launches.** This spends real OKB. See [`scripts/v16/README.md`](../scripts/v16/README.md) for the wallet keys it needs. The result must be PASS.

  ```bash
  node scripts/v16/v16-live-e2e.mjs --deployment deployments/xlayer-196-v1-6.json \
    --rpc https://xlayerrpc.okx.com --require-v16 --allow-live --out <results-folder>
  ```

### Switch the site and the bot

- [ ] **11. Migrate the repository** on a new branch. Preview first, then apply:

  ```bash
  node scripts/v16-migrate/migrate-v16.mjs --deployment deployments/xlayer-196-v1-6.json --e2e <results-folder> --dry-run
  node scripts/v16-migrate/migrate-v16.mjs --deployment deployments/xlayer-196-v1-6.json --e2e <results-folder>
  node scripts/pin-code-hashes.mjs --rpc https://rpc.xlayer.tech --rpc https://xlayerrpc.okx.com --write
  node scripts/v16-migrate/migrate-v16.mjs --deployment deployments/xlayer-196-v1-6.json --e2e <results-folder> --test
  node scripts/sync-addresses.mjs --write
  node scripts/sync-doc-metrics.mjs --write
  node scripts/ci/address-guard.mjs --write --source-commit <v1.6-sha>
  ```

  The second command pins the code of the contracts, and the site refuses to send anything until it has run. The third changes nothing and runs the tests. Then update by hand the documents it lists at the end. The last command signs off the new addresses: `<v1.6-sha>` is the full commit from step 7, and CI compares the live contracts with a build of it. Run that command again if an address changes later in this pull request. Commit `.github/signed-off-addresses.json` with the rest. That commit must stay on a branch or tag in this repository.
- [ ] **12. Check custom token addresses.** This must report a match with the deployed `LaunchpadTokenDeployer`:

  ```bash
  node scripts/token-creation-code.mjs --check --rpc https://rpc.xlayer.tech
  ```

- [ ] **13. OWNER: merge the switch.** Wait for green CI. The check **OWNER, READ BEFORE MERGING** is red on purpose: open its summary and compare every `NEW` address with step 8. It is not a required check, so it does not block the merge. Then make sure Vercel has built it as the new production deployment. If you turned off automatic domains in Vercel, press **Promote** on it.
- [ ] **14. Check the live site.** Run `node scripts/verify-production.mjs`. Then, by hand: connect a wallet, open one V1.5 token and one V1.6 token, and do a small buy and sell on each.
- [ ] **15. Check the bot's next run** (within about 15 minutes). The log must show `keeper: finished v1.5 with exit code 0` and then `keeper: finished v1.6 with exit code 0`. The `keeper-state` branch must hold both `state.json` (V1.5) and `state-v1.6.json`. The first V1.6 runs read the chain from the V1.6 deployment block, about 20,000 blocks at a time. Payouts to V1.6 holders start when that has caught up, which can take several runs. Until then the log says `cold-start holder scan in progress`, and holders can already claim by themselves.
- [ ] **16. OWNER: close V1.5 to new launches** once steps 14 and 15 pass. Turn its quotes off as shown in [Turn quotes off or on](#turn-quotes-off-or-on). V1.5 tokens are not affected.
- [ ] **17. OWNER: move ownership to the multisig** after a few quiet days, with [`scripts/v16/MULTISIG.md`](../scripts/v16/MULTISIG.md). Afterwards every owner action, including turning V1.6 quotes off, waits for the timelock delay.

Do not ship other site changes for the first day. On Vercel's Hobby plan you can only go back one production deployment, so an extra deployment would remove the way back to V1.5.

## Roll back

Roll back if launches, trades or claims fail on V1.6, or the site shows wrong amounts. If only the site is broken, steps 1 to 3 are enough.

- [ ] **1. OWNER: put the old site back.** This takes seconds and does not rebuild. In Vercel, open the project, then Deployments, choose the production deployment noted in go-live step 6, and choose Instant Rollback (or Promote). From a terminal: `vercel rollback <deployment-url>`.
- [ ] **2. Check okpad.family** loads and shows V1.5 tokens. While rolled back, Vercel does not put new deployments on the domain by itself.
- [ ] **3. Tell users** what happened, and that V1.6 tokens still trade on Uniswap and their funds are not lost.
- [ ] **4. OWNER: reopen V1.5.** If you closed V1.5 in go-live step 16, turn its quotes back on.
- [ ] **5. OWNER: close V1.6.** Turn V1.6 quotes off so nobody launches there. V1.5 comes first so there is always one place to launch.
- [ ] **6. Plan for V1.6 holders.** After step 7 the scheduled bot serves V1.5 only. V1.6 tokens keep collecting rewards on-chain, and anyone can call `syncRewards()` and `claim()` on their dividend pools, but automatic payouts for them stop. If V1.6 has dividend tokens with holders, do not merge step 8 until a second bot run for V1.6 is arranged.
- [ ] **7. Revert the migration.** Make a pull request that undoes only the switch and keeps `deployments/xlayer-196-v1-6.json`:

  ```bash
  git revert -m 1 <switch-merge-commit>     # leave out -m 1 if it was a squash merge
  node scripts/check-manifests.mjs
  node scripts/token-creation-code.mjs --check
  node scripts/sync-addresses.mjs --check
  node scripts/ci/address-guard.mjs --check
  ```

  The revert also brings back the V1.5 sign-off. If the last command still fails, other addresses changed since: check them, then run it with `--write` instead of `--check`.

- [ ] **8. OWNER: merge the revert, then promote it.** When its production deployment is ready, run `vercel promote <new-deployment-url>`. This also turns automatic production deployments back on.
- [ ] **9. Check the bot's next run.** It must finish without errors. `state.json` stays the V1.5 file through both switches, so V1.5 holder history is not lost.

## Turn quotes off or on

A launch needs an enabled quote asset, so turning all 29 off stops new launches on that factory. Existing tokens keep working. Each quote is one transaction, and OKB is first in the list. Only the factory's owner can do this.

```bash
export RPC_URL=https://rpc.xlayer.tech
# The factory to change. V1.5 after the switch:
export FACTORY=$(jq -r .previousV1_5.contracts.DirectLaunchFactory deployments/xlayer-196.json)
# V1.6:
# export FACTORY=$(jq -r .contracts.DirectLaunchFactory deployments/xlayer-196-v1-6.json)
export ALLOWED=false     # false = off, true = on

jq -r '.quotes[] | [.address, .decimals, .presetsWei[]] | @tsv' deployments/xlayer-196-quotes.json > /tmp/okpad-quotes.tsv
while read -r Q DEC P0 P1 P2 <&3; do
  cast send "$FACTORY" "setQuote(address,bool,uint8,uint256,uint256,uint256)" \
    "$Q" "$ALLOWED" "$DEC" "$P0" "$P1" "$P2" --rpc-url "$RPC_URL" --ledger || break
done 3< /tmp/okpad-quotes.tsv
```

Before the switch (or after the revert), the V1.5 factory is `.contracts.DirectLaunchFactory` in `deployments/xlayer-196.json`. Always print `$FACTORY` and compare it with the explorer before signing.

Check the result. Every line must show the value you set:

```bash
while read -r Q _ <&3; do
  cast call "$FACTORY" "quoteConfig(address)(bool,uint8,uint256,uint256,uint256)" "$Q" --rpc-url "$RPC_URL" | sed -n 1p
done 3< /tmp/okpad-quotes.tsv | sort | uniq -c
```

If V1.6 already belongs to the timelock, the same calls go through Safe, schedule, delay and execute instead of `cast send`.
