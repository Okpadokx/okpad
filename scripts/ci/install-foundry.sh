#!/usr/bin/env bash
# Install the fixed release directly. This avoids the moving foundryup bootstrap
# download that has returned HTTP 403 during otherwise reproducible CI runs.
set -euo pipefail

version=v1.10.1
sha256=577ba5548f74748c7e75bd324a98084b8812b1a34001b5c9527c832975ad06bc
asset="foundry_${version}_linux_amd64.tar.gz"
url="https://github.com/foundry-rs/foundry/releases/download/${version}/${asset}"

# All callers are GitHub-hosted ubuntu-latest x86_64 jobs. Never silently
# substitute an unpinned binary when the runner architecture changes.
if [[ "$(uname -s):$(uname -m)" != Linux:x86_64 ]]; then
  echo "Unsupported Foundry CI runner" >&2
  exit 1
fi
: "${RUNNER_TEMP:?RUNNER_TEMP must be set}"
: "${GITHUB_PATH:?GITHUB_PATH must be set}"

install_dir="$(mktemp -d "${RUNNER_TEMP}/okpad-foundry.XXXXXXXX")"
bundle="${install_dir}/${asset}"
# Retries apply only to downloading the same pinned bytes, not tests, assertions,
# or on-chain checks. An exhausted retry or checksum mismatch always fails CI.
curl --proto '=https' --proto-redir '=https' --location --fail --silent --show-error \
  --retry 3 --retry-all-errors --retry-max-time 180 --connect-timeout 15 --max-time 180 \
  --output "$bundle" "$url"
printf '%s  %s\n' "$sha256" "$bundle" | sha256sum --check --strict
tar --extract --gzip --file "$bundle" --directory "$install_dir" --no-same-owner --no-same-permissions forge cast anvil
rm "$bundle"
"$install_dir/forge" --version
printf '%s\n' "$install_dir" >> "$GITHUB_PATH"
