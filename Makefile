.PHONY: test test-contracts test-sdk build-web verify-manifests verify-mainnet check-rpc export-abis

test: test-contracts test-sdk verify-manifests

test-contracts:
	cd contracts && forge build && forge test --no-match-path "*Fork*"

test-sdk:
	cd sdk && npm ci && npm run typecheck && npm test

build-web:
	cd web && npm ci && node scripts/check-abi.mjs && npm run build

verify-manifests:
	node scripts/check-manifests.mjs

verify-mainnet:
	node scripts/verify-live-mainnet.mjs

check-rpc:
	node scripts/check-rpc-health.mjs

export-abis:
	cd contracts && forge build
	node scripts/export-abis.mjs
