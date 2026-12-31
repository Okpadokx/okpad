#!/usr/bin/env bash
# Live smoke test for the V1.6 DirectLaunchFactory on X Layer.
# Reads the RPC and the test-wallet key from the environment. Never prints the key.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$ROOT/deployments/xlayer-196-v1-6.json"

RPC="${XLAYER_RPC_URL:-}"
KEY="${LIVE_SMOKE_PRIVATE_KEY:-}"
BUY_WEI="${LIVE_SMOKE_BUY_WEI:-100000000000000}" # 0.0001 OKB
IMAGE="${LIVE_SMOKE_IMAGE:-https://okpad.family/og.jpg}"
TWITTER="${LIVE_SMOKE_TWITTER:-https://x.com/okpadfamily}"
TELEGRAM="${LIVE_SMOKE_TELEGRAM:-https://t.me/okpadfamily}"
WEBSITE="${LIVE_SMOKE_WEBSITE:-https://okpad.family}"

if [[ -z "$RPC" || -z "$KEY" ]]; then
  echo "Set XLAYER_RPC_URL and LIVE_SMOKE_PRIVATE_KEY. The key is never printed." >&2
  exit 2
fi
if ! command -v cast >/dev/null || ! command -v python3 >/dev/null || ! command -v node >/dev/null; then
  echo "This script needs Foundry cast, python3 and Node.js." >&2
  exit 2
fi

if [[ "${LIVE_SMOKE_OUTPUT_FILTERED:-}" != "1" ]]; then
  exec python3 "$HERE/redact.py" bash "$HERE/run.sh" "$@"
fi

MINE_ONLY=0
if [[ "$#" == 1 && "$1" == "--mine-only" ]]; then
  MINE_ONLY=1
elif [[ "$#" != 0 ]]; then
  echo "Usage: bash scripts/live-smoke/run.sh [--mine-only]" >&2
  exit 2
fi

SALT="${LIVE_SMOKE_SALT:-}"
if [[ -n "$SALT" ]]; then
  if [[ ! "$SALT" =~ ^0x[0-9a-fA-F]{64}$ ]]; then
    echo "LIVE_SMOKE_SALT must be a 32-byte 0x-prefixed hex value." >&2
    exit 2
  fi
  if [[ -z "${LIVE_SMOKE_NAME:-}" || -z "${LIVE_SMOKE_SYMBOL:-}" ]]; then
    echo "Set LIVE_SMOKE_NAME and LIVE_SMOKE_SYMBOL to the values used to mine LIVE_SMOKE_SALT." >&2
    exit 2
  fi
fi

redact() {
  local text="$1"
  local bare="${KEY#0x}"
  text="${text//$KEY/[REDACTED]}"
  text="${text//$bare/[REDACTED]}"
  printf '%s\n' "$text"
}

note() { redact "$*"; }

# cast call --json, then one plain value. Default cast output is not safe to reuse.
call() {
  cast call "$@" --rpc-url "$RPC" --json | python3 "$HERE/decode_cast.py"
}

FACTORY="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["contracts"]["DirectLaunchFactory"])' "$MANIFEST")"
LOCKER="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["contracts"]["LpLocker"])' "$MANIFEST")"
ROUTER_FEE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["contracts"]["FeeRouter"])' "$MANIFEST")"
WOKB="0xe538905cf8410324e03A5A23C1c177a474D59b2b"
SWAP="0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA"
POOL_FEE=10000

WALLET="$(cast wallet address --private-key "$KEY")"
CHAIN="$(cast chain-id --rpc-url "$RPC")"
if [[ "$CHAIN" != "196" ]]; then
  echo "Expected chain 196, got $CHAIN" >&2
  exit 1
fi

STAMP="$(date +%s | tail -c 6)"
NAME="${LIVE_SMOKE_NAME:-Smoke ${STAMP}}"
SYMBOL="${LIVE_SMOKE_SYMBOL:-S${STAMP}}"
META="$(python3 -c 'import json,sys; print(json.dumps({"description":"live smoke","image":sys.argv[1],"twitter":sys.argv[2],"telegram":sys.argv[3],"website":sys.argv[4]}, separators=(",",":")))' "$IMAGE" "$TWITTER" "$TELEGRAM" "$WEBSITE")"

note "wallet $WALLET"
note "factory $FACTORY"
note "metadata $META"

NONCE="$(call "$FACTORY" "creatorNonce(address)(uint256)" "$WALLET")"
TOKEN_DEPLOYER="$(call "$FACTORY" "tokenDeployer()(address)")"
SALT_RESULT="$(node "$HERE/salt.mjs" salt "$FACTORY" "$WALLET" "$TOKEN_DEPLOYER" "$NONCE" "$NAME" "$SYMBOL")"
SALT="$(printf '%s\n' "$SALT_RESULT" | sed -n '1p')"
PREDICTED="$(printf '%s\n' "$SALT_RESULT" | sed -n '2p')"
if [[ -z "$SALT" || -z "$PREDICTED" ]]; then
  echo "No 0C0C salt found" >&2
  exit 1
fi
note "salt $SALT"
note "predicted $PREDICTED"
if [[ "${PREDICTED,,}" != *0c0c ]]; then
  echo "predicted address does not end in 0C0C" >&2
  exit 1
fi

ONCHAIN_PREDICTED="$(call "$FACTORY" "predictToken(address,string,string,bytes32)(address)" "$WALLET" "$NAME" "$SYMBOL" "$SALT")"
note "prediction expected $PREDICTED"
note "prediction observed $ONCHAIN_PREDICTED"
if [[ "${ONCHAIN_PREDICTED,,}" != "${PREDICTED,,}" ]]; then
  echo "local prediction does not match the factory; no transaction sent" >&2
  exit 1
fi

if [[ "$MINE_ONLY" == 1 ]]; then
  printf 'export LIVE_SMOKE_NAME=%q\n' "$NAME"
  printf 'export LIVE_SMOKE_SYMBOL=%q\n' "$SYMBOL"
  printf 'export LIVE_SMOKE_SALT=%q\n' "$SALT"
  note "mining only; no transaction sent"
  exit 0
fi

FEE="$(call "$FACTORY" "launchFeeOKB()(uint256)")"
note "launch fee wei $FEE"

send() {
  local label="$1"
  shift
  local out
  out="$(cast send --rpc-url "$RPC" --private-key "$KEY" --json "$@")"
  local hash status
  hash="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["transactionHash"])' <<<"$out")"
  status="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("status",""))' <<<"$out")"
  note "$label tx $hash status $status"
  if [[ "$status" != "0x1" && "$status" != "1" ]]; then
    echo "$label failed" >&2
    exit 1
  fi
  LAST_HASH="$hash"
  LAST_RECEIPT="$out"
}

send "launch" "$FACTORY" "launch(string,string,string,address,uint8,bytes32,uint256)" \
  "$NAME" "$SYMBOL" "$META" "$WALLET" 0 "$SALT" 0 --value "$FEE"

TOKEN="$(python3 -c '
import json,sys
receipt=json.load(sys.stdin)
topic="0x960117d9fa918d6b1620adc356dd137a62564c22bf2a785e1a96cb5985bbfcb5"
for log in receipt.get("logs", []):
    topics=log.get("topics") or []
    if topics and topics[0].lower()==topic and len(topics) >= 2:
        print("0x"+topics[1][-40:])
        break
' <<<"$LAST_RECEIPT")"
if [[ -z "$TOKEN" ]]; then
  echo "launch receipt had no token" >&2
  exit 1
fi
note "token $TOKEN"
if [[ "${TOKEN,,}" != "${PREDICTED,,}" ]]; then
  note "expected token $PREDICTED"
  note "observed token $TOKEN"
  exit 1
fi
note "token match expected $PREDICTED observed $TOKEN"

# Cast can decode JSON-looking strings into objects, so read and decode the raw ABI data.
INFO_CALL="$(node "$HERE/salt.mjs" calldata "$TOKEN")"
cast call "$FACTORY" --data "$INFO_CALL" --rpc-url "$RPC" |
  LIVE_SMOKE_EXPECTED_METADATA="$META" python3 "$HERE/metadata.py" "$TOKEN"

BEFORE_TOKENS="$(call "$TOKEN" "balanceOf(address)(uint256)" "$WALLET")"
send "buy" "$SWAP" "exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))" \
  "($WOKB,$TOKEN,$POOL_FEE,$WALLET,$BUY_WEI,1,0)" --value "$BUY_WEI"
AFTER_TOKENS="$(call "$TOKEN" "balanceOf(address)(uint256)" "$WALLET")"
note "buy expected token balance above $BEFORE_TOKENS"
note "buy observed token balance $AFTER_TOKENS"
python3 -c 'import sys; before=int(sys.argv[1]); after=int(sys.argv[2]);
sys.exit(0 if after>before else 1)' "$BEFORE_TOKENS" "$AFTER_TOKENS"

BOUGHT="$(python3 -c 'import sys; print(int(sys.argv[2])-int(sys.argv[1]))' "$BEFORE_TOKENS" "$AFTER_TOKENS")"
send "approve token" "$TOKEN" "approve(address,uint256)" "$SWAP" "$BOUGHT"
BEFORE_WOKB="$(call "$WOKB" "balanceOf(address)(uint256)" "$WALLET")"
send "sell" "$SWAP" "exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))" \
  "($TOKEN,$WOKB,$POOL_FEE,$WALLET,$BOUGHT,1,0)"
AFTER_WOKB="$(call "$WOKB" "balanceOf(address)(uint256)" "$WALLET")"
note "sell expected WOKB balance above $BEFORE_WOKB"
note "sell observed WOKB balance $AFTER_WOKB"
python3 -c 'import sys; before=int(sys.argv[1]); after=int(sys.argv[2]);
sys.exit(0 if after>before else 1)' "$BEFORE_WOKB" "$AFTER_WOKB"

send "collect fees" "$LOCKER" "collectFeesForToken(address)" "$TOKEN"
CLAIMABLE="$(call "$ROUTER_FEE" "creatorFees(address)(uint256)" "$WALLET")"
note "claim expected creator fees above 0"
note "claim observed creator fees $CLAIMABLE"
python3 -c 'import sys; sys.exit(0 if int(sys.argv[1])>0 else 1)' "$CLAIMABLE"
BEFORE_OKB="$(cast balance "$WALLET" --rpc-url "$RPC")"
send "claim" "$ROUTER_FEE" "claimCreatorFees()"
AFTER_CLAIM="$(call "$ROUTER_FEE" "creatorFees(address)(uint256)" "$WALLET")"
AFTER_OKB="$(cast balance "$WALLET" --rpc-url "$RPC")"
note "claim expected remaining creator fees 0"
note "claim observed remaining creator fees $AFTER_CLAIM"
note "wallet OKB before claim $BEFORE_OKB after $AFTER_OKB"
python3 -c 'import sys; sys.exit(0 if int(sys.argv[1])==0 else 1)' "$AFTER_CLAIM"
note "live smoke passed"
