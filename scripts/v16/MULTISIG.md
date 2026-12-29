# Moving OKPad V1.6 ownership to a Safe multisig + timelock (X Layer, chain 196)

These are the steps for moving ownership of the V1.6 contracts from the deployer wallet to a
Safe multisig that acts through an OpenZeppelin TimelockController. **Nothing here has been run on live X Layer.** The steps were rehearsed on a local X Layer fork on Dec 29, 2026 against V1.6 commit 7e06746 (see the rehearsal note at the end).
Every transaction below is for the owner to send. This file only prepares the steps.

In V1.6 every ownable contract uses OpenZeppelin Ownable2Step:

| Contract | Ownership in V1.6 | Owner-only functions that remain after deployment |
| --- | --- | --- |
| DirectLaunchFactory | Ownable2Step (new in V1.6) | setLaunchFeeOKB (capped by MAX_LAUNCH_FEE_OKB = 1 OKB), setQuote |
| FeeRouter | Ownable2Step (new in V1.6) | setAndLockMainToken (one-shot), buyback schedule / caller reward / price guard, quote route pause and the 48 h route proposal flow |
| LpLocker | Ownable2Step (new in V1.6) | none left after wiring (setFactory is one-shot); owner can still clear parked fees without a TWAP floor |
| LaunchpadTokenDeployer | Ownable2Step (new in V1.6) | none left after wiring (setFactory is one-shot) |
| HolderDividendFactory | Ownable2Step (already in V1.5) | none left after wiring (setTaxRouter is one-shot) |
| TaxRouter, HolderDividendPool, LaunchpadToken | no owner | none |

Two-step means the current owner calls transferOwnership(newOwner), which only sets pendingOwner.
The new owner must then call acceptOwnership(). Until it does, the old owner stays in control, so a
wrong address cannot lock governance out.

## 0. Values to fill in

    export RPC_URL=https://rpc.xlayer.tech
    export DEPLOY_JSON=/workspace/okpad-v16-tools/okpad-v16-deploy.json   # written by deploy-v16.mjs
    export FACTORY=$(jq -r .contracts.DirectLaunchFactory "$DEPLOY_JSON")
    export FEE_ROUTER=$(jq -r .contracts.FeeRouter "$DEPLOY_JSON")
    export LP_LOCKER=$(jq -r .contracts.LpLocker "$DEPLOY_JSON")
    export TOKEN_DEPLOYER=$(jq -r .contracts.LaunchpadTokenDeployer "$DEPLOY_JSON")
    export DIV_FACTORY=$(jq -r .contracts.HolderDividendFactory "$DEPLOY_JSON")
    export CURRENT_OWNER=<deployer address, from .deployer in the deployment file>
    export SAFE=<Safe address, filled in after step 1>
    export TIMELOCK=<TimelockController address, filled in after step 2>

Use a hardware wallet for the current owner (--ledger / --trezor). Never put a private key on a
command line or in a file in the repo.

## 1. Create the Safe on X Layer

Safe v1.4.1 is deployed on X Layer 196 at the canonical addresses. I checked this on
Dec 29, 2026 by comparing the code hash on https://xlayerrpc.okx.com with the safe-deployments repo:

| Contract | Address | Code hash matches safe-deployments |
| --- | --- | --- |
| SafeL2 1.4.1 | 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762 | yes |
| Safe 1.4.1 | 0x41675C099F32341bf84BFc5382aF534df5C7461a | yes |
| SafeProxyFactory 1.4.1 | 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67 | yes |

1. Open https://app.safe.global, pick X Layer, and create a Safe with hardware-wallet signers.
   Suggested: 2-of-3 at launch, 3-of-5 later.
2. Record the Safe address as SAFE and check it has code:

       cast code "$SAFE" --rpc-url "$RPC_URL" | head -c 66; echo
       cast call "$SAFE" "getThreshold()(uint256)" --rpc-url "$RPC_URL"
       cast call "$SAFE" "getOwners()(address[])" --rpc-url "$RPC_URL"

3. Send a 0 OKB transaction from the Safe to itself, signed by the threshold, to prove signing works.

## 2. Deploy the TimelockController

Deploy OpenZeppelin TimelockController from the version vendored in this repo
(contracts/lib/openzeppelin-contracts, v5.x). Constructor arguments:

- minDelay: 86400 (24 h), or 172800 (48 h)
- proposers: [SAFE]
- executors: [0x0000000000000000000000000000000000000000] (anyone may execute after the delay) or [SAFE]
- admin: 0x0000000000000000000000000000000000000000 (no external admin; the timelock manages itself)

From a checkout of the V1.6 commit:

    cd contracts
    forge create lib/openzeppelin-contracts/contracts/governance/TimelockController.sol:TimelockController \
      --rpc-url "$RPC_URL" --ledger --broadcast \
      --constructor-args 86400 "[$SAFE]" "[0x0000000000000000000000000000000000000000]" 0x0000000000000000000000000000000000000000

--constructor-args must stay last, because it takes every value after it. Without --broadcast the command only
simulates; run it that way first. Set TIMELOCK to the "Deployed to" address it prints.

Verify:

    cast call "$TIMELOCK" "getMinDelay()(uint256)" --rpc-url "$RPC_URL"
    cast call "$TIMELOCK" "hasRole(bytes32,address)(bool)" $(cast call "$TIMELOCK" "PROPOSER_ROLE()(bytes32)" --rpc-url "$RPC_URL") "$SAFE" --rpc-url "$RPC_URL"
    cast call "$TIMELOCK" "hasRole(bytes32,address)(bool)" $(cast call "$TIMELOCK" "CANCELLER_ROLE()(bytes32)" --rpc-url "$RPC_URL") "$SAFE" --rpc-url "$RPC_URL"
    cast call "$TIMELOCK" "hasRole(bytes32,address)(bool)" 0x0000000000000000000000000000000000000000000000000000000000000000 "$CURRENT_OWNER" --rpc-url "$RPC_URL"

Expected: minDelay as chosen, the Safe has PROPOSER_ROLE and CANCELLER_ROLE, and the current
owner does not hold DEFAULT_ADMIN_ROLE (the zero bytes32). In OZ v5 the timelock grants
DEFAULT_ADMIN_ROLE to itself, and the optional admin only gets it when it is not address(0).

## 3. Start the transfer on each contract (current owner)

Simulate first, then send. Repeat for all five contracts.

    for C in "$FACTORY" "$FEE_ROUTER" "$LP_LOCKER" "$TOKEN_DEPLOYER" "$DIV_FACTORY"; do
      cast call "$C" "owner()(address)" --rpc-url "$RPC_URL"
      cast call "$C" "pendingOwner()(address)" --rpc-url "$RPC_URL"
      cast call "$C" "transferOwnership(address)" "$TIMELOCK" --from "$CURRENT_OWNER" --rpc-url "$RPC_URL"
    done

    for C in "$FACTORY" "$FEE_ROUTER" "$LP_LOCKER" "$TOKEN_DEPLOYER" "$DIV_FACTORY"; do
      cast send "$C" "transferOwnership(address)" "$TIMELOCK" --rpc-url "$RPC_URL" --ledger
    done

After these transactions owner() is still CURRENT_OWNER and pendingOwner() is TIMELOCK:

    for C in "$FACTORY" "$FEE_ROUTER" "$LP_LOCKER" "$TOKEN_DEPLOYER" "$DIV_FACTORY"; do
      echo "$C owner=$(cast call "$C" "owner()(address)" --rpc-url "$RPC_URL") pending=$(cast call "$C" "pendingOwner()(address)" --rpc-url "$RPC_URL")"
    done

To cancel before acceptance, the current owner calls transferOwnership(address(0)), which clears
the pending owner, or transferOwnership to a different address.

## 4. Timelock accepts ownership

The timelock must call acceptOwnership() on each contract. That call goes through the Safe ->
timelock flow: the Safe schedules it, waits minDelay, then it is executed.

For each contract C, the calldata is:

    ACCEPT=$(cast calldata "acceptOwnership()")

Safe transaction (Transaction Builder in the Safe app), sent twice per contract, once to schedule
and once to execute:

1. Schedule. To: TIMELOCK. Function: schedule(address,uint256,bytes,bytes32,bytes32,uint256)
   - target = C
   - value = 0
   - data = ACCEPT
   - predecessor = 0x00..00
   - salt = a unique bytes32, e.g. keccak of "okpad-v16-accept-<contract name>"
   - delay = minDelay
2. Wait until the delay has passed. Check with:

       cast call "$TIMELOCK" "isOperationReady(bytes32)(bool)" <operation id> --rpc-url "$RPC_URL"

   The operation id is:

       cast call "$TIMELOCK" "hashOperation(address,uint256,bytes,bytes32,bytes32)(bytes32)" "$C" 0 "$ACCEPT" 0x0000000000000000000000000000000000000000000000000000000000000000 <salt> --rpc-url "$RPC_URL"

3. Execute. To: TIMELOCK. Function: execute(address,uint256,bytes,bytes32,bytes32)
   with the same target, value, data, predecessor and salt.

The five acceptOwnership calls can also be one scheduleBatch / executeBatch.

## 5. Verify

    for C in "$FACTORY" "$FEE_ROUTER" "$LP_LOCKER" "$TOKEN_DEPLOYER" "$DIV_FACTORY"; do
      echo "$C owner=$(cast call "$C" "owner()(address)" --rpc-url "$RPC_URL") pending=$(cast call "$C" "pendingOwner()(address)" --rpc-url "$RPC_URL")"
    done

Expected: owner() = TIMELOCK and pendingOwner() = 0x0000000000000000000000000000000000000000 on all five.

Then run a harmless governance action end to end, for example setLaunchFeeOKB with the current
0.01 OKB value, through Safe -> schedule -> delay -> execute, and confirm it succeeds.

## Notes

- Ownership does not give access to locked LP, user funds, creator fees or the treasury. There is
  no pause, mint or blacklist.
- Do not renounce ownership. Renouncing is immediate even with Ownable2Step.
- The V1.5 deployment that is live today still uses one-step Ownable on DirectLaunchFactory,
  FeeRouter, LpLocker and LaunchpadTokenDeployer. These steps are for V1.6.

## Rehearsal note (local fork, Dec 29, 2026)

Run on a local anvil fork of X Layer 196 with the V1.6 deployment from commit 7e06746. No live transaction was sent.

- Safe: a 2-of-3 Safe was created on the fork through SafeProxyFactory 1.4.1 (0x4e1DCf7A...ec67) with SafeL2 1.4.1 (0x29fcB43b...C762) as the singleton. A 0 OKB self-send approved by 2 owners succeeded.
- TimelockController from contracts/lib/openzeppelin-contracts (v5.7.0) deployed with minDelay 86400, proposers [Safe], executors [address(0)], admin address(0). The Safe had PROPOSER_ROLE and CANCELLER_ROLE; neither the deployer nor the Safe had DEFAULT_ADMIN_ROLE.
- The deployer called transferOwnership(timelock) on DirectLaunchFactory, FeeRouter, LpLocker, LaunchpadTokenDeployer and HolderDividendFactory. owner() stayed the deployer and pendingOwner() became the timelock on all five.
- The Safe scheduled acceptOwnership() for each contract. Executing before the delay reverted. After 24 h all five operations were ready and were executed by a third-party account.
- Result: owner() = timelock and pendingOwner() = 0 on all five. The former owner could no longer call setLaunchFeeOKB. A setLaunchFeeOKB(0.01 OKB) call went through Safe -> schedule -> 24 h -> execute, and setLaunchFeeOKB above 1 OKB still reverted LaunchFeeTooHigh.
- On the fork, Safe transactions were approved with approveHash by two anvil test owners instead of hardware-wallet signatures.
