# Launch day: official OKPad token

Checklist for launching the official OKPad token on X Layer (chain 196) and locking it as the buyback target. Do the steps in order. Stop at the first failure.

This page is a runbook. It does not send a transaction, change Vercel, or redeploy the site.

**OWNER** marks a step only the project owner can do. Those steps spend OKB or change production. Everyone else can rehearse on a fork and run the read-only checks.

## Facts that cannot be undone

- `FeeRouter.setAndLockMainToken(address)` can be called **once**. After it succeeds, `mainToken` and `mainTokenLocked` stay as they are. There is no unlock, replace, or admin override.
- If the wrong address is locked, buybacks buy and burn that token forever. The site can be pointed at the same wrong address, but the chain cannot be corrected.
- Dry-run the lock with `eth_call` **before** sending it. A dry-run that reverts is a stop. A dry-run that succeeds still needs a second person to read the token address out loud against the launch receipt.
- The live owner is `0x448311052223c8B090e9f5d0D5E33881f3AE97af`. On launch day that wallet signs from a Foundry encrypted keystore named `okpad-owner`. Import the key once. Signing commands use the keystore account. Never print a key. Never paste a key or a keystore password into a ticket or a chat.

Contracts:

| Role | Address |
| --- | --- |
| DirectLaunchFactory | `0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe` |
| FeeRouter | `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` |
| TaxRouter | `0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D` |
| LpLocker | `0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64` |

The main token must be a V1.6 launch quoted in WOKB. `setAndLockMainToken` reverts with `InvalidMainToken` or `QuoteMismatch` otherwise.

## Rehearse first (fork only)

Needs Foundry (`anvil`, `cast`) and Node 20+. This starts a local fork of `https://rpc.xlayer.tech` and writes only to `127.0.0.1`. The live owner key is not loaded. The rehearsal imports throwaway keystores `okpad-owner` and `okpad-deployer` into a temp directory outside the repo, hands fork ownership to `okpad-owner`, and signs the launch and the lock with `--account okpad-owner`. The temp keystore is deleted when the run ends.

```bash
node scripts/launch-day/verify-main-token.mjs --rpc https://rpc.xlayer.tech --expect-unset
node scripts/launch-day/rehearse.mjs
```

Expected:

- The verifier prints `PASS` for chain id 196, the owner, `mainToken` unset, unlocked, and `pokeBuyback` reverting `MainTokenNotLocked`. It ends with `verify-main-token passed`.
- The rehearsal prints `PASS` for: keystore accounts imported, fork owner is the keystore account, predicted pool is clear, main token launched, wrong caller reverts, owner `eth_call` dry-run, dry-run did not write, owner locked main token, second lock reverts, other-coin trade sends buyback share toward the main token, and `verify-main-token` on the fork. It ends with `rehearsal passed`.

If the live verifier fails because `mainToken` is already set, stop. Do not launch another official token.

## Launch day

Set these in the owner terminal. They are public addresses, not secrets.

```bash
export RPC_URL=https://rpc.xlayer.tech
export FACTORY=0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe
export FEE_ROUTER=0x8F8C14014d215aD892454F93cfbb925073b1B8cF
export OWNER=0x448311052223c8B090e9f5d0D5E33881f3AE97af
```

Import the signing keys once, on the owner machine. The prompt asks for the private key and then a keystore password. Neither is shown. The encrypted files land in `~/.foundry/keystores/`, outside this repo.

```bash
cast wallet import okpad-owner --interactive
cast wallet import okpad-deployer --interactive
cast wallet address --account okpad-owner
```

Expected: `cast wallet address --account okpad-owner` prints `$OWNER`. If it prints a different address, stop. Do not send.

Later `cast send` lines use `--account okpad-owner`. Foundry asks for the keystore password. For an unattended terminal, put the password in a file outside the repo, mode `600`, and add `--password-file /path/outside/the/repo/keystore-password`. Never commit that file. Never put the password on the command line.

Fallback, only if the keystore cannot be unlocked on launch day: sign with a hardware wallet (`--ledger` or `--trezor`) whose address is `$OWNER`. Do not fall back to `--private-key`.

### 0. Confirm the chain is still unset

```bash
node scripts/launch-day/verify-main-token.mjs --rpc "$RPC_URL" --expect-unset
cast call "$FEE_ROUTER" "owner()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "mainToken()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "mainTokenLocked()(bool)" --rpc-url "$RPC_URL"
```

Expected: verifier passed; owner is `$OWNER`; `mainToken` is `0x0000000000000000000000000000000000000000`; `mainTokenLocked` is `false`.

### 1. OWNER: launch the main token

Launch through the V1.6 factory. Pay the 0.01 OKB launch fee. This runbook does not send an initial buy, so `minTokensOut` stays `0`. Use a fresh salt.

```bash
export WOKB=0xe538905cf8410324e03A5A23C1c177a474D59b2b
export SALT=$(cast keccak "okpad-main-token-$(date -u +%Y%m%dT%H%M%SZ)")
# Predict first. Write this address down.
export PREDICTED=$(cast call "$FACTORY" "predictToken(address,string,string,bytes32)(address)" \
  "$OWNER" "OKPad" "OKPAD" "$SALT" --rpc-url "$RPC_URL")
echo "$PREDICTED"

# Stop if that token's 1% WOKB pool already exists. A pool created first at
# another price makes launch revert PoolPriceMismatch. Pick a new salt and
# predict again. Do not send the launch.
export V3_FACTORY=$(cast call "$FACTORY" "v3Factory()(address)" --rpc-url "$RPC_URL")
export POOL=$(cast call "$V3_FACTORY" "getPool(address,address,uint24)(address)" \
  "$PREDICTED" "$WOKB" 10000 --rpc-url "$RPC_URL")
echo "$POOL"
```

Expected: `POOL` is `0x0000000000000000000000000000000000000000`. If it is any other address, stop and pick a new salt. If the pool exists, also read the price:

```bash
cast call "$POOL" "slot0()(uint160,int24,uint16,uint16,uint16,uint8,bool)" --rpc-url "$RPC_URL"
```

Preset 0 expects `14160672437088442034756227` when `$PREDICTED` is below WOKB, or `443254932399781146543600852788155` otherwise. Any other price would revert `PoolPriceMismatch`. Either way, an existing pool is a stop: pick a new salt.

```bash
# Dry-run the launch (eth_call). Nothing is sent.
cast call "$FACTORY" "launch(string,string,string,address,uint8,bytes32,uint256)" \
  "OKPad" "OKPAD" "ipfs://<metadata>" "$OWNER" 0 "$SALT" 0 \
  --from "$OWNER" --value 0.01ether --rpc-url "$RPC_URL"
```

If the dry-run reverts, stop and fix the inputs. A `PoolPriceMismatch` revert means the predicted pool was created first: pick a new salt, predict again, and repeat the pool check. Then send:

```bash
cast send "$FACTORY" "launch(string,string,string,address,uint8,bytes32,uint256)" \
  "OKPad" "OKPAD" "ipfs://<metadata>" "$OWNER" 0 "$SALT" 0 \
  --value 0.01ether --rpc-url "$RPC_URL" \
  --account okpad-owner
```

Read the token address from the `TokenLaunched` log, or:

```bash
export TOKEN=<address from the receipt>
cast call "$FACTORY" "isLaunchToken(address)(bool)" "$TOKEN" --rpc-url "$RPC_URL"
cast call "$FACTORY" "quoteOf(address)(address)" "$TOKEN" --rpc-url "$RPC_URL"
```

Expected: `true`, and quote `0xe538905cf8410324e03A5A23C1c177a474D59b2b` (WOKB). Compare `$TOKEN` with the predicted address. If they differ, stop. Do not lock.

### 2. OWNER: dry-run, then lock

Wrong caller must revert. Then the owner dry-runs. Only then send.

```bash
# Must revert OwnableUnauthorizedAccount. Use any address that is not the owner.
cast call "$FEE_ROUTER" "setAndLockMainToken(address)" "$TOKEN" \
  --from 0x00000000000000000000000000000000000000a1 --rpc-url "$RPC_URL"

# Dry-run as the owner. This is eth_call. It must succeed and must not change state.
cast call "$FEE_ROUTER" "setAndLockMainToken(address)" "$TOKEN" \
  --from "$OWNER" --rpc-url "$RPC_URL"

cast call "$FEE_ROUTER" "mainToken()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "mainTokenLocked()(bool)" --rpc-url "$RPC_URL"
```

Expected after the dry-run: `mainToken` is still the zero address and `mainTokenLocked` is still `false`. If the dry-run reverts, **do not send**. Common causes: `$TOKEN` is not the launch from step 1, quote is not WOKB, caller is not the owner, or the lock already happened.

Read `$TOKEN` again against the launch receipt. Then send, once:

```bash
cast send "$FEE_ROUTER" "setAndLockMainToken(address)" "$TOKEN" \
  --rpc-url "$RPC_URL" --account okpad-owner
```

```bash
cast call "$FEE_ROUTER" "mainToken()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "mainTokenLocked()(bool)" --rpc-url "$RPC_URL"
# Must revert MainTokenAlreadyLocked
cast call "$FEE_ROUTER" "setAndLockMainToken(address)" "$TOKEN" \
  --from "$OWNER" --rpc-url "$RPC_URL"
```

Expected: `mainToken` equals `$TOKEN`, `mainTokenLocked` is `true`, and a second lock reverts.

### 3. OWNER: set the production site address

In Vercel, production environment only:

- Name: `NEXT_PUBLIC_MAIN_TOKEN_ADDRESS`
- Value: the locked `$TOKEN` from step 2, checksummed

Do not set this until step 2 has succeeded and the read-back matches. The site uses this value on `/docs` as "Official OKPad token". A wrong value here does not change the chain, but it will show the wrong official token until the next redeploy.

This repository change does not set the variable.

### 4. OWNER: redeploy

Redeploy the production site so the new environment variable is in the build. Wait until the production deployment is the one serving `https://okpad.family`.

This repository change does not redeploy.

### 5. Verify live (read-only)

```bash
node scripts/launch-day/verify-main-token.mjs \
  --rpc "$RPC_URL" --token "$TOKEN" --site https://okpad.family
```

Expected `PASS` lines:

- chain id 196
- FeeRouter owner and factory owner
- `FeeRouter.mainToken` equals `$TOKEN`
- `FeeRouter.mainTokenLocked` is true
- token is a V1.6 launch quoted in WOKB
- `pokeBuyback` no longer reverts `MainTokenNotLocked` (a later guard such as cooldown or TWAP is allowed)
- `/docs` HTML contains `$TOKEN`
- `/api/snapshot?chain=mainnet` reports the same `mainToken` and `mainTokenLocked: true`

The verifier ends with `verify-main-token passed`. Then open `/docs` and `/?tab=burn` and confirm the same address.

A trade on any other V1.6 coin still splits fees 70 / 10 / 20. The 20% buyback share accrues in `pendingBuybackOKB` and is later swapped into `$TOKEN` by `pokeBuyback`.

## What if

### Predicted pool already exists, or launch dry-run reverts PoolPriceMismatch

Do not send. Pick a new salt, predict the new address, and check `getPool` again. A pool created first for the predicted token can make `DirectLaunchFactory.launch` revert `PoolPriceMismatch`. Retrying with another salt is enough. Do not lock a token from a failed launch.

### Dry-run of the lock reverts

Do not send. Read the revert:

| Revert | Meaning |
| --- | --- |
| `OwnableUnauthorizedAccount` | Caller is not the owner. |
| `MainTokenAlreadyLocked` | The one-shot lock already happened. Read `mainToken()` and stop. |
| `InvalidMainToken` | `$TOKEN` is not a V1.6 launch on this factory. |
| `QuoteMismatch` | `$TOKEN` is not quoted in WOKB. |
| `ZeroAddress` | `$TOKEN` is empty. |
| `WiringIncomplete` | Factory wiring is not locked. This should already be done on V1.6. |

### Launch succeeded, lock not sent

The token exists and trades. Buybacks stay off (`pokeBuyback` reverts `MainTokenNotLocked`). Repeat step 2 with the same `$TOKEN`. Do not launch a second official token unless the first one is the wrong token **and** the lock has not been sent.

### Wrong token launched, lock not sent

Do not lock it. Launch the intended token, predict and dry-run again, then lock the intended address. The unused launch stays a normal V1.6 coin.

### Wrong token locked

This cannot be undone. `setAndLockMainToken` will revert `MainTokenAlreadyLocked` forever. Buybacks will buy and burn the locked token. Do not try a second lock. Do not set `NEXT_PUBLIC_MAIN_TOKEN_ADDRESS` to a different address than `FeeRouter.mainToken()`: the site would then disagree with the chain. Stop, record the locked address, the launch tx and the lock tx, and follow [Incident Response](./incident-response.md).

This is why the dry-run and the spoken address check in step 2 are mandatory.

### Site address wrong, chain correct

The chain lock stays. Fix `NEXT_PUBLIC_MAIN_TOKEN_ADDRESS` to match `FeeRouter.mainToken()`, redeploy, and run step 5 again. Until that redeploy, `/docs` can show the wrong official token. Trading and buybacks still follow the chain.

### Site redeploy failed after the lock

The chain is already locked. Buybacks can run. Re-run the production deploy. Do not send another lock.

### Need to stop new launches

That is a separate owner action (`setQuote` on the factory). It does not unlock the main token. See [V1.6 Go-Live and Rollback](./go-live-v1-6.md).

## What this runbook does not do

- No mainnet transaction from CI or from the rehearsal.
- No merge, no contract deploy, no Vercel environment change, no production redeploy.
