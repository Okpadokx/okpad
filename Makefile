.PHONY: security-evidence check-risk-map test test-contracts test-sdk build-web verify-manifests verify-mainnet check-rpc export-abis

test: test-contracts test-sdk verify-manifests

test-contracts:
	cd contracts && forge build && forge test --no-match-path "*Fork*"

test-sdk:
	cd sdk && npm ci && npm run typecheck && npm test

build-web:
	cd web && npm ci && npm run typecheck && node scripts/check-abi.mjs && npm run build

verify-manifests:
	node scripts/check-manifests.mjs
	node scripts/sync-addresses.mjs --check
	node scripts/check-docs-links.mjs
	node scripts/check-owner-onchain.mjs

verify-mainnet:
	node scripts/verify-live-mainnet.mjs

check-rpc:
	node scripts/check-rpc-health.mjs

export-abis:
	cd contracts && forge build
	node scripts/export-abis.mjs

# Internal verification evidence: commit, tool versions, live source parity,
# on-chain code hashes, non-fork contract tests, and the risk-to-test map.
# Add FORK=1 to also run the X Layer fork suites. Output: security-evidence/
security-evidence:
	node scripts/security-evidence.mjs $(if $(FORK),--fork,)

# Offline check that every test named in the risk-to-test map exists.
check-risk-map:
	node scripts/security-evidence.mjs --check-map
