#!/usr/bin/env bash
# Rehearses docs and scripts for the ownership handover on a private local chain. No real network, no real key.
#
#   scripts/rehearsal/handover-anvil.sh <contracts-dir> <1.5|1.6> [timelock-artifact.json]
#
# <contracts-dir> must already be built with forge. The Safe is a stand-in contract with the Safe read functions;
# its transactions are sent by impersonation. So this proves the OKPad and timelock side, not Safe itself.
set -euo pipefail
DIR="$(cd "$1" && pwd)"; VERSION="$2"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TIMELOCK_JSON="${3:-$DIR/out/TimelockController.sol/TimelockController.json}"
PORT="${PORT:-18977}"; export RPC_URL="http://127.0.0.1:$PORT"
TMP="$(mktemp -d)"
anvil --port "$PORT" --chain-id 196 --hardfork cancun --silent & ANVIL=$!
trap 'kill $ANVIL 2>/dev/null; rm -rf "$TMP"' EXIT
for _ in $(seq 50); do cast chain-id --rpc-url "$RPC_URL" >/dev/null 2>&1 && break; sleep 0.2; done

ACCOUNTS=($(cast rpc eth_accounts --rpc-url "$RPC_URL" | jq -r '.[]'))
OLD="${ACCOUNTS[0]}"; STRANGER="${ACCOUNTS[1]}"
ZERO=0x0000000000000000000000000000000000000000
ZERO32=0x0000000000000000000000000000000000000000000000000000000000000000
export SAFE=0x00000000000000000000000000000000005afe01
WOKB=0xe538905cf8410324e03A5A23C1c177a474D59b2b; X=0x000000000000000000000000000000000000dEaD; TREASURY=0x3679a78B588e75877017875Da74ea62ea966239A

send() { cast send "$@" --unlocked --rpc-url "$RPC_URL" --json | jq -e '.status == "0x1"' >/dev/null; }
deploy() { # artifact, constructor signature, args
  local code args=""
  code="$(jq -r .bytecode.object "$1")"
  [ $# -gt 1 ] && args="$(cast abi-encode "$2" "${@:3}")"
  cast send --from "$OLD" --unlocked --rpc-url "$RPC_URL" --json --create "$code${args#0x}" | jq -r .contractAddress
}
refuses() { if send "$@" 2>/dev/null; then echo "FAIL  should have been refused: $*"; exit 1; fi; }
art() { echo "$DIR/out/$1.sol/$1.json"; }

FEE=$(deploy "$(art FeeRouter)" 'f(address,address,address,address,address)' "$OLD" "$TREASURY" $WOKB $X $X)
LOCK=$(deploy "$(art LpLocker)" 'f(address,address,address,address,address)' "$OLD" $X $WOKB $X "$FEE")
DEP=$(deploy "$(art LaunchpadTokenDeployer)" 'f(address)' "$OLD")
FAC=$(deploy "$(art DirectLaunchFactory)" 'f(address,address,address,address,address,address,address,address)' "$OLD" "$FEE" "$LOCK" $X $X $X $WOKB "$DEP")
DIV=$(deploy "$(art HolderDividendFactory)" 'f(address,address,address,address,address,address,address,address)' "$OLD" "$FEE" "$FAC" "$LOCK" $X $X $X $WOKB)
TAX=0x000000000000000000000000000000000000fA11
send "$DEP" 'setFactory(address)' "$FAC" --from "$OLD"
send "$LOCK" 'setFactory(address)' "$FAC" --from "$OLD"
send "$FEE" 'setWiring(address,address)' "$FAC" "$LOCK" --from "$OLD"
send "$FEE" 'setTaxRouter(address)' $TAX --from "$OLD"
send "$DIV" 'setTaxRouter(address)' $TAX --from "$OLD"
send "$FAC" 'setDividendFactory(address)' "$DIV" --from "$OLD"
export MANIFEST="$TMP/manifest.json"
jq -n --arg v "$VERSION" --arg t "$TREASURY" --arg a "$FAC" --arg b "$FEE" --arg c "$LOCK" --arg d "$DEP" --arg e "$DIV" --arg f $TAX \
  '{version:$v, platformTreasury:$t, contracts:{DirectLaunchFactory:$a, FeeRouter:$b, LpLocker:$c, LaunchpadTokenDeployer:$d, HolderDividendFactory:$e, TaxRouter:$f}}' > "$MANIFEST"

# Stand-in Safe: getThreshold() = 2, getOwners() = [two addresses], every other call succeeds with nothing.
cast rpc anvil_setCode $SAFE 0x5f3560e01c8063e75235b81460195763a0e67e2b14602257005b60025f5260205ff35b60205f52600260205261011160405261022260605260805ff3 --rpc-url "$RPC_URL" >/dev/null
cast rpc anvil_impersonateAccount $SAFE --rpc-url "$RPC_URL" >/dev/null
cast rpc anvil_setBalance $SAFE 0xde0b6b3a7640000 --rpc-url "$RPC_URL" >/dev/null

CHECK="$ROOT/scripts/v16/handover-check.sh"
WATCH() { (cd "$ROOT/keeper" && KEEPER_WATCH_MANIFESTS="$MANIFEST" KEEPER_WATCH_STATE_PATH="$TMP/watch.json" KEEPER_RPC_URLS="$RPC_URL" node dist/watch.js 2>&1 || true); }
advance() { cast rpc anvil_mine 0xa --rpc-url "$RPC_URL" >/dev/null; }
if [ -f "$ROOT/keeper/dist/watch.js" ]; then advance; grep -q watch_started <<<"$(WATCH)"; fi

echo "== a wrong address (no code) is caught before anything is sent"
if NEW_OWNER="$STRANGER" "$CHECK" before >/dev/null 2>&1; then echo "FAIL  wrong address was accepted"; exit 1; fi

echo "== timelock"
TIMELOCK=$(deploy "$TIMELOCK_JSON" 'f(uint256,address[],address[],address)' 86400 "[$SAFE]" "[$ZERO]" $ZERO)
export NEW_OWNER="$TIMELOCK"
"$CHECK" before

ACCEPT=$(cast calldata 'acceptOwnership()')
through_timelock() { # target, data, salt
  send "$TIMELOCK" 'schedule(address,uint256,bytes,bytes32,bytes32,uint256)' "$1" 0 "$2" $ZERO32 "$3" 86400 --from $SAFE
  refuses "$TIMELOCK" 'execute(address,uint256,bytes,bytes32,bytes32)' "$1" 0 "$2" $ZERO32 "$3" --from "$STRANGER"
  cast rpc evm_increaseTime 86401 --rpc-url "$RPC_URL" >/dev/null; advance
  send "$TIMELOCK" 'execute(address,uint256,bytes,bytes32,bytes32)' "$1" 0 "$2" $ZERO32 "$3" --from "$STRANGER"
}

if [ "$VERSION" = 1.5 ]; then
  echo "== V1.5: prove the timelock works on HolderDividendFactory (two-step) before the one-step contracts"
  send "$DIV" 'transferOwnership(address)' "$TIMELOCK" --from "$OLD"
  through_timelock "$DIV" "$ACCEPT" "$(cast keccak okpad-v15-accept-HolderDividendFactory)"
  [ "$(cast call "$DIV" 'owner()(address)' --rpc-url "$RPC_URL")" = "$(cast to-check-sum-address "$TIMELOCK")" ]
  for C in "$FAC" "$FEE" "$LOCK" "$DEP"; do send "$C" 'transferOwnership(address)' "$TIMELOCK" --from "$OLD"; done
else
  echo "== V1.6: start all five, cancel one, start it again"
  for C in "$FAC" "$FEE" "$LOCK" "$DEP" "$DIV"; do send "$C" 'transferOwnership(address)' "$TIMELOCK" --from "$OLD"; done
  send "$FEE" 'transferOwnership(address)' $ZERO --from "$OLD"
  if "$CHECK" pending >/dev/null 2>&1; then echo "FAIL  cancelled transfer was not noticed"; exit 1; fi
  send "$FEE" 'transferOwnership(address)' "$TIMELOCK" --from "$OLD"
  "$CHECK" pending
  send "$FAC" 'setLaunchFeeOKB(uint256)' 10000000000000000 --from "$OLD"   # the old owner is still in control
  refuses "$FAC" 'acceptOwnership()' --from "$STRANGER"
  for C in "$FAC" "$FEE" "$LOCK" "$DEP" "$DIV"; do through_timelock "$C" "$ACCEPT" "$(cast keccak "okpad-v16-accept-$C")"; done
fi
"$CHECK" after

echo "== the old wallet has lost control, the timelock has it"
refuses "$FAC" 'setLaunchFeeOKB(uint256)' 1 --from "$OLD"
through_timelock "$FAC" "$(cast calldata 'setLaunchFeeOKB(uint256)' 20000000000000000)" "$(cast keccak okpad-first-action)"
[ "$(cast call "$FAC" 'launchFeeOKB()(uint256)' --rpc-url "$RPC_URL" | cut -d' ' -f1)" = 20000000000000000 ]

if [ -f "$ROOT/keeper/dist/watch.js" ]; then
  echo "== the watcher saw all of it"
  advance   # the watcher stays 5 blocks behind the head
  OUT="$(WATCH)"
  grep -q "FeeRouter: owner CHANGED" <<<"$OUT"
  grep -q "launchFeeOKB: 10000000000000000 -> 20000000000000000" <<<"$OUT"
  grep -q "nothing changed" <<<"$(WATCH)"
fi
echo "REHEARSAL PASS (V$VERSION)"
