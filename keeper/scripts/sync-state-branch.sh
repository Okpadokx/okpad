#!/usr/bin/env bash
set -euo pipefail

# Usage: sync-state-branch.sh <pull|push> <state-json-path> [branch-name]
# Persists ONLY keeper state.json on a dedicated orphan branch (default: keeper-state).
# Never touches main/develop and never includes secrets.
# On pull: distinguishes "branch does not exist yet" from network/auth errors and FAILS on errors.

MODE="${1:-}"
STATE_FILE="${2:-keeper-data/state.json}"
BRANCH="${3:-keeper-state}"
WORK_DIR="/tmp/okpad-keeper-state-repo"

if [ -z "$MODE" ] || { [ "$MODE" != "pull" ] && [ "$MODE" != "push" ]; }; then
  echo "usage: $0 <pull|push> <state-json-path> [branch-name]" >&2
  exit 1
fi

if [ -z "${GITHUB_REPOSITORY:-}" ] || [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "sync-state-branch: GITHUB_REPOSITORY or GITHUB_TOKEN not set; skipping remote sync" >&2
  exit 0
fi

REMOTE_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"

if [ "$MODE" = "pull" ]; then
  rm -rf "$WORK_DIR"
  # Fail loudly on network/auth errors instead of silently wiping state!
  LS_OUT="$(git ls-remote --heads "$REMOTE_URL" "$BRANCH")"
  if [ -z "$LS_OUT" ]; then
    echo "sync-state-branch: remote branch $BRANCH does not exist yet; starting with fresh state"
    exit 0
  fi
  git clone --depth 1 --branch "$BRANCH" --single-branch "$REMOTE_URL" "$WORK_DIR"
  if [ -f "$WORK_DIR/state.json" ]; then
    mkdir -p "$(dirname "$STATE_FILE")"
    cp "$WORK_DIR/state.json" "$STATE_FILE"
    echo "sync-state-branch: restored state.json from branch $BRANCH"
    # Later-deployment state files (state-v<version>.json), present only after a later deployment exists.
    for extra in "$WORK_DIR"/state-v*.json; do
      [ -f "$extra" ] || continue
      cp "$extra" "$(dirname "$STATE_FILE")/$(basename "$extra")"
      echo "sync-state-branch: restored $(basename "$extra") from branch $BRANCH"
    done
  else
    echo "sync-state-branch: branch $BRANCH exists without state.json; failing to avoid silent reset" >&2
    exit 1
  fi
  exit 0
fi

# MODE = push
STATE_DIR="$(dirname "$STATE_FILE")"
if [ ! -f "$STATE_FILE" ]; then
  echo "sync-state-branch: no $STATE_FILE to push"
  exit 0
fi

# Validate JSON and guard against accidental secret leakage
node -e '
const fs = require("fs");
const raw = fs.readFileSync(process.argv[1], "utf8");
const parsed = JSON.parse(raw);
if (typeof parsed !== "object" || parsed === null || typeof parsed.version !== "number") {
  throw new Error("invalid keeper state.json schema");
}
if (/PRIVATE_KEY|gho_|ghp_|github_pat_/i.test(raw)) {
  throw new Error("refusing to push suspicious content in state.json");
}
' "$STATE_FILE"
BASE_NAME="$(basename "$STATE_FILE" .json)"
for extra in "$STATE_DIR"/"$BASE_NAME"-v*.json; do
  [ -f "$extra" ] || continue
  node -e '
const fs = require("fs");
const raw = fs.readFileSync(process.argv[1], "utf8");
const parsed = JSON.parse(raw);
if (typeof parsed !== "object" || parsed === null || typeof parsed.version !== "number") {
  throw new Error("invalid keeper state schema in " + process.argv[1]);
}
if (/PRIVATE_KEY|gho_|ghp_|github_pat_/i.test(raw)) {
  throw new Error("refusing to push suspicious content in " + process.argv[1]);
}
' "$extra"
done

if [ ! -d "$WORK_DIR/.git" ]; then
  rm -rf "$WORK_DIR"
  LS_OUT="$(git ls-remote --heads "$REMOTE_URL" "$BRANCH")"
  if [ -n "$LS_OUT" ]; then
    git clone --depth 1 --branch "$BRANCH" --single-branch "$REMOTE_URL" "$WORK_DIR"
  else
    mkdir -p "$WORK_DIR"
    git -C "$WORK_DIR" init -b "$BRANCH"
    git -C "$WORK_DIR" remote add origin "$REMOTE_URL"
  fi
fi

cp "$STATE_FILE" "$WORK_DIR/state.json"
for extra in "$STATE_DIR"/"$BASE_NAME"-v*.json; do
  [ -f "$extra" ] || continue
  cp "$extra" "$WORK_DIR/$(basename "$extra")"
done
git -C "$WORK_DIR" config user.name "okpad-keeper[bot]"
git -C "$WORK_DIR" config user.email "okpad-keeper[bot]@users.noreply.github.com"
git -C "$WORK_DIR" add state.json
for extra in "$WORK_DIR"/state-v*.json; do
  [ -f "$extra" ] || continue
  git -C "$WORK_DIR" add "$(basename "$extra")"
done

if git -C "$WORK_DIR" diff --cached --quiet; then
  exit 0
fi

git -C "$WORK_DIR" commit -m "chore(keeper): checkpoint state $(date -u +%Y-%m-%dT%H:%M:%SZ)"
git -C "$WORK_DIR" push origin "$BRANCH"
echo "sync-state-branch: pushed updated state.json to branch $BRANCH"
