#!/usr/bin/env bash
# Rehearse moving V1.5 and V1.6 ownership to a Safe on a local anvil fork of X Layer 196.
# Reads live state to build the fork. Sends nothing to live X Layer.
#
#   scripts/rehearsal/safe-ownership-anvil.sh [SAFE]
#
# If SAFE is omitted, a 2-of-3 Safe is created on the fork through the Safe 1.4.1 factory
# recorded in scripts/v16/MULTISIG.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FORK_URL="${FORK_URL:-https://rpc.xlayer.tech}"
# Last block where every V1.5 and V1.6 ownable contract was still owned by the deployer, with no pending transfer.
FORK_BLOCK="${FORK_BLOCK:-79935374}"
PORT="${PORT:-18556}"
RPC_URL="http://127.0.0.1:$PORT"
MULTISIG="$ROOT/scripts/v16/MULTISIG.md"
MANIFEST="$ROOT/deployments/xlayer-196.json"
SAFE_ARG="${1:-}"
ZERO="0x$(printf '0%.0s' {1..40})"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }
need anvil
need cast
need node
need jq

SAFE_SINGLETON="$(awk -F'|' '/SafeL2 1.4.1/ {gsub(/ /,"",$3); print $3; exit}' "$MULTISIG")"
SAFE_FACTORY="$(awk -F'|' '/SafeProxyFactory 1.4.1/ {gsub(/ /,"",$3); print $3; exit}' "$MULTISIG")"
[ -n "$SAFE_SINGLETON" ] && [ -n "$SAFE_FACTORY" ] || { echo "Safe factory addresses missing from $MULTISIG" >&2; exit 1; }
PROXY_CREATION="$(cast keccak 'ProxyCreation(address,address)')"
CHAIN="$(cast chain-id --rpc-url "$FORK_URL")"
[ "$CHAIN" = 196 ] || { echo "fork source is chain $CHAIN, expected 196" >&2; exit 1; }

# Snapshot live owners before the fork writes anything. Read-only.
LIVE_BEFORE=""
for RECORD in .contracts .previousV1_5.contracts; do
  for NAME in DirectLaunchFactory FeeRouter LpLocker LaunchpadTokenDeployer HolderDividendFactory; do
    ADDR="$(jq -r "$RECORD.$NAME" "$MANIFEST")"
    LIVE_BEFORE+="$ADDR=$(cast call "$ADDR" 'owner()(address)' --rpc-url "$FORK_URL" | tr 'A-F' 'a-f')"$'\n'
  done
done

anvil --fork-url "$FORK_URL" --fork-block-number "$FORK_BLOCK" --chain-id 196 --hardfork cancun --port "$PORT" --silent &
ANVIL=$!
trap 'kill $ANVIL 2>/dev/null || true' EXIT
for _ in $(seq 80); do
  cast chain-id --rpc-url "$RPC_URL" >/dev/null 2>&1 && break
  sleep 0.25
done
[ "$(cast chain-id --rpc-url "$RPC_URL")" = 196 ]
[ "$(cast block-number --rpc-url "$RPC_URL")" = "$FORK_BLOCK" ]

if [ -z "$SAFE_ARG" ]; then
  ACCOUNTS=($(cast rpc eth_accounts --rpc-url "$RPC_URL" | jq -r '.[]'))
  INIT="$(cast calldata 'setup(address[],uint256,address,bytes,address,address,uint256,address)' \
    "[${ACCOUNTS[0]},${ACCOUNTS[1]},${ACCOUNTS[2]}]" 2 \
    "$ZERO" 0x "$ZERO" "$ZERO" 0 "$ZERO")"
  RECEIPT="$(cast send "$SAFE_FACTORY" 'createProxyWithNonce(address,bytes,uint256)' "$SAFE_SINGLETON" "$INIT" 0 \
    --from "${ACCOUNTS[0]}" --unlocked --rpc-url "$RPC_URL" --json)"
  TOPIC="$(echo "$RECEIPT" | jq -r --arg t "$PROXY_CREATION" '.logs[] | select(.topics[0]==$t) | .topics[1]' | head -1)"
  [ -n "$TOPIC" ] && [ "$TOPIC" != null ] || { echo "Safe proxy was not created" >&2; exit 1; }
  SAFE_ARG="$(cast to-check-sum-address "0x${TOPIC: -40}")"
fi

echo "Safe $SAFE_ARG"
echo "== check must fail before the transfer"
if node "$ROOT/scripts/v16/check-ownership-safe.mjs" "$SAFE_ARG" --rpc "$RPC_URL"; then
  echo "FAIL  check passed before ownership moved" >&2
  exit 1
fi

echo "== transfer on the fork"
node "$ROOT/scripts/v16/transfer-ownership-to-safe.mjs" "$SAFE_ARG" --rpc "$RPC_URL"

echo "== check must pass after the transfer"
node "$ROOT/scripts/v16/check-ownership-safe.mjs" "$SAFE_ARG" --rpc "$RPC_URL"

echo "== live X Layer owners match the snapshot taken before the fork"
LIVE_AFTER=""
for RECORD in .contracts .previousV1_5.contracts; do
  for NAME in DirectLaunchFactory FeeRouter LpLocker LaunchpadTokenDeployer HolderDividendFactory; do
    ADDR="$(jq -r "$RECORD.$NAME" "$MANIFEST")"
    LIVE="$(cast call "$ADDR" 'owner()(address)' --rpc-url "$FORK_URL" | tr 'A-F' 'a-f')"
    LIVE_AFTER+="$ADDR=$LIVE"$'\n'
    echo "PASS  live $NAME $ADDR owner=$LIVE"
  done
done
if [ "$LIVE_BEFORE" != "$LIVE_AFTER" ]; then
  echo "FAIL  live owners changed during the rehearsal" >&2
  exit 1
fi
echo "REHEARSAL PASS"
