# Integrate with OKPad

> **Package status:** `@okpad/sdk`, `@okpad/cli`, and `@okpad/mcp` are **not published on npm**. Build them from source in this repository.

## TypeScript SDK (`@okpad/sdk`)

Source: [`sdk/`](../sdk/README.md). Provides verified X Layer Mainnet (`196`) addresses, typed `as const` ABIs, the 29-asset quote registry, fee-split math, `sqrtPriceX96` helpers, and unsigned transaction builders.

```bash
git clone https://github.com/Okpadokx/okpad.git
cd okpad/sdk
npm ci
npm run build
npm test
```

## Developer CLI (`@okpad/cli`)

Source: [`cli/`](../cli/README.md). Read-only RPC queries and dry-run unsigned launch calldata. Supports `--json` on every command and never holds private keys.

```bash
cd okpad/sdk && npm ci
cd ../cli && npm ci && npm run build
node dist/index.js --help
```

## Agent MCP Server (`@okpad/mcp`)

Source: [`mcp/`](../mcp/README.md). JSON-RPC 2.0 over stdio for MCP clients (Claude Desktop, Cursor). Reads live X Layer state and builds unsigned transactions; never signs or broadcasts.

```bash
cd okpad/sdk && npm ci
cd ../mcp && npm ci && npm run build && npm test
```

## HTTP API

The OpenAPI 3.1 specification is in [`docs/openapi.yaml`](./openapi.yaml).

| Endpoint | Description |
| --- | --- |
| `GET https://okpad.family/api/snapshot?chain=mainnet` | Protocol state, `FeeRouter` totals, and launched tokens with pool, quote, supply, and price |
| `GET https://okpad.family/api/token/{address}?chain=mainnet` | Detailed state for one launched token |

## Data Manifests and Token Lists

- Live deployment manifest: [`deployments/xlayer-196.json`](../deployments/xlayer-196.json)
- Quote asset registry (29 pairs): [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json)
- Uniswap-format token list: [`tokenlists/xlayer-196.tokenlist.json`](../tokenlists/xlayer-196.tokenlist.json)
- Compiled ABIs: [`abis/`](../abis/README.md)
- X Layer event indexer: [`indexer/`](../indexer/README.md)
