#!/usr/bin/env bash
# Read-only checks for moving OKPad ownership. It sends nothing and needs no key.
#
#   NEW_OWNER=0x... scripts/v16/handover-check.sh before    is the new owner able to take over?
#   NEW_OWNER=0x... scripts/v16/handover-check.sh pending   did every transfer start? (two-step contracts)
#   NEW_OWNER=0x... scripts/v16/handover-check.sh after     does the new owner control everything?
#
# Settings: RPC_URL, MANIFEST (default deployments/xlayer-196.json), RECORD (default ".", use ".previousV1_5"
# for V1.5 after the switch), SAFE (needed when NEW_OWNER is a timelock).
set -euo pipefail

STAGE="${1:-}"
case "$STAGE" in before|pending|after) ;; *) echo "usage: NEW_OWNER=0x... $0 before|pending|after" >&2; exit 2 ;; esac
RPC_URL="${RPC_URL:-https://rpc.xlayer.tech}"
MANIFEST="${MANIFEST:-$(cd "$(dirname "$0")/../.." && pwd)/deployments/xlayer-196.json}"
RECORD="${RECORD:-.}"
: "${NEW_OWNER:?Set NEW_OWNER to the new owner address}"
ZERO=0x0000000000000000000000000000000000000000
FAILED=0

ok() { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAILED=1; }
same() { [ "$(echo "$1" | tr 'A-F' 'a-f')" = "$(echo "$2" | tr 'A-F' 'a-f')" ]; }
read_call() { cast call "$1" "$2" "${@:3}" --rpc-url "$RPC_URL"; }

CHAIN="$(cast chain-id --rpc-url "$RPC_URL")"
[ "$CHAIN" = 196 ] && ok "connected to X Layer (196)" || bad "wrong network: $CHAIN"

if [ "$STAGE" = before ]; then
  [ "$(cast code "$NEW_OWNER" --rpc-url "$RPC_URL")" != 0x ] && ok "new owner is a contract" || bad "new owner has no code: wrong address, wrong network, or an ordinary wallet"
  if DELAY="$(read_call "$NEW_OWNER" 'getMinDelay()(uint256)' 2>/dev/null)"; then
    DELAY="${DELAY%% *}"
    : "${SAFE:?NEW_OWNER is a timelock: set SAFE to the Safe address too}"
    [ "$DELAY" -ge 86400 ] && ok "timelock delay is $((DELAY / 3600)) hours" || bad "timelock delay is only $DELAY seconds"
    for ROLE in PROPOSER_ROLE CANCELLER_ROLE; do
      ID="$(cast keccak "$ROLE")"
      [ "$(read_call "$NEW_OWNER" 'hasRole(bytes32,address)(bool)' "$ID" "$SAFE")" = true ] && ok "Safe has $ROLE" || bad "Safe does not have $ROLE"
    done
    ADMIN=0x0000000000000000000000000000000000000000000000000000000000000000
    CURRENT="$(read_call "$(jq -r "$RECORD | .contracts.FeeRouter" "$MANIFEST")" 'owner()(address)')"
    for WHO in "$CURRENT" "$SAFE"; do
      [ "$(read_call "$NEW_OWNER" 'hasRole(bytes32,address)(bool)' "$ADMIN" "$WHO")" = false ] && ok "$WHO is not a timelock admin" || bad "$WHO is a timelock admin and could skip the delay"
    done
    [ "$(read_call "$NEW_OWNER" 'hasRole(bytes32,address)(bool)' "$(cast keccak PROPOSER_ROLE)" "$CURRENT")" = false ] && ok "the current owner wallet is not a proposer" || bad "the current owner wallet is a proposer"
  else
    SAFE="$NEW_OWNER"
  fi
  if THRESHOLD="$(read_call "$SAFE" 'getThreshold()(uint256)' 2>/dev/null)"; then
    [ "${THRESHOLD%% *}" -ge 2 ] && ok "Safe needs $THRESHOLD signatures" || bad "Safe needs only $THRESHOLD signature"
    echo "      Safe signers: $(read_call "$SAFE" 'getOwners()(address[])')"
  else
    bad "$SAFE does not answer like a Safe"
  fi
fi

for NAME in DirectLaunchFactory FeeRouter LpLocker LaunchpadTokenDeployer HolderDividendFactory; do
  C="$(jq -r "$RECORD | .contracts.$NAME // empty" "$MANIFEST")"
  [ -n "$C" ] || { bad "$NAME is not in $MANIFEST"; continue; }
  OWNER="$(read_call "$C" 'owner()(address)')"
  PENDING="$(read_call "$C" 'pendingOwner()(address)' 2>/dev/null || echo one-step)"
  case "$STAGE" in
    before) echo "      $NAME $C owner=$OWNER pending=$PENDING" ;;
    pending)
      if [ "$PENDING" = one-step ]; then echo "SKIP  $NAME has no pending step"
      elif same "$PENDING" "$NEW_OWNER"; then ok "$NAME waits for the new owner to accept"
      else bad "$NAME pending owner is $PENDING"; fi ;;
    after)
      if ! same "$OWNER" "$NEW_OWNER"; then bad "$NAME still belongs to $OWNER"
      elif [ "$PENDING" != one-step ] && ! same "$PENDING" "$ZERO"; then bad "$NAME has another transfer waiting to $PENDING"
      else ok "$NAME belongs to the new owner"; fi ;;
  esac
done

if [ "$FAILED" = 0 ]; then echo "RESULT: PASS"; else echo "RESULT: FAIL. Stop and do not continue."; exit 1; fi
