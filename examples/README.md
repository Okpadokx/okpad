# OKPad developer examples

Runnable TypeScript/JavaScript examples backed by [`@okpad/sdk`](../sdk). Every
script talks to **X Layer Mainnet (chain 196)** with read-only calls. No private
key is needed, and nothing is signed or broadcast.

The HTTP API of the OKPad web app is described in
[`docs/openapi.yaml`](../docs/openapi.yaml) (OpenAPI 3.1).

## Setup

```bash
# 1. Build the local SDK
cd sdk
npm ci
npm run build

# 2. Install the examples (links @okpad/sdk from ../sdk)
cd ../examples
npm install
```

Optional: set `XLAYER_RPC_URL` to use a different X Layer Mainnet RPC endpoint.
The default is `https://rpc.xlayer.tech`.

## Examples

| Script | What it does |
| --- | --- |
| `01-list-tokens-and-quotes.mjs` | Reads `tokenCount`, lists every launched token with `tokenAt` + `getTokenInfo`, and checks all 29 quote assets in `@okpad/sdk` against the on-chain `allowedQuotes` list and `quoteConfig` presets. Exits 1 if the SDK registry and the chain disagree. |
| `02-prepare-launch-calldata.mjs` | Builds unsigned `launchQuoted` calldata with `encodeLaunchQuotedCall`, decodes it to confirm the parameters, shows that invalid tax values are rejected, and dry-runs the launch with `eth_call`, comparing the result to `predictToken`. |
| `03-read-fee-router.mjs` | Reads live `FeeRouter` totals and checks that `splitProtocolFee` from the SDK matches `FeeRouter.previewSplit` on-chain, including rounding dust. Also lists claimable creator fees per fee recipient. |

```bash
node 01-list-tokens-and-quotes.mjs
node 02-prepare-launch-calldata.mjs
node 03-read-fee-router.mjs

# or via npm scripts
npm run list
npm run launch-calldata
npm run fee-router
```

Each script checks that the RPC reports chain id `196` before reading, and exits
with a non-zero code if any verification fails.

## Calling the web API

```bash
curl "https://okpad.family/api/snapshot?chain=mainnet"
curl -X POST "https://okpad.family/api/rpc?chain=mainnet" \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

See [`docs/openapi.yaml`](../docs/openapi.yaml) for every endpoint, parameter,
response schema, and error code.
