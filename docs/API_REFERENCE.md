# Web API Reference

The Next.js app exposes cached read endpoints for launchpad state. Both handlers run on the Node.js runtime and are dynamic.

Cache header on success:

```http
Cache-Control: public, s-maxage=5, stale-while-revalidate=30
```

The in-process cache treats a snapshot as fresh for 5 seconds and may serve a stale snapshot for up to 30 seconds while a refresh runs. Concurrent refreshes for the same chain share one in-flight request.

## `GET /api/snapshot`

Query:

| Parameter | Values | Default |
| --- | --- | --- |
| `chain` | `mainnet`, `testnet` | `mainnet` |

Success body shape (numeric strings below are illustrative, not a live reading):

```json
{
  "chainKey": "mainnet",
  "deployed": true,
  "launchFee": "10000000000000000",
  "blockNumber": "79683477",
  "chainId": 196,
  "feeRouter": {
    "mainToken": "0x0000000000000000000000000000000000000000",
    "mainTokenLocked": false,
    "platformTreasury": "0x3679a78B588e75877017875Da74ea62ea966239A",
    "pendingBuybackOKB": "0",
    "totalFeesCollected": "0",
    "totalCreatorFeesAccrued": "0",
    "totalTreasuryFeesAccrued": "0",
    "totalOkbSpentOnBuybacks": "0",
    "totalMainTokenBurned": "0",
    "treasuryFees": "0",
    "mainTokenSupply": "0"
  },
  "tokens": []
}
```

Integer fields are decimal strings. `feeRouter` is `null` when the router cannot be read.

Each token row includes `address`, `creator`, `feeRecipient`, `name`, `symbol`, `metadataURI`, `createdAt`, `pool`, `positionId`, `lpNftTokenId`, `startingMcOkb`, `tokenIsToken0`, `quote`, `startingMc`, `extraTaxBps`, `quoteDecimals`, `quoteSymbol`, `totalSupply`, `price`, `marketCap`, `volumeOkb`, and `liquidity`.

Errors:

| Status | Body |
| --- | --- |
| 400 | `{ "error": "Unknown chain" }` |
| 502 | `{ "error": "Snapshot unavailable" }` |

## `GET /api/token/[address]`

Query `chain` is the same as `/api/snapshot`.

Success body:

```json
{
  "chainKey": "mainnet",
  "deployed": true,
  "feeRouter": {},
  "token": null
}
```

`token` is the matching row from the launch snapshot, or `null` if the address is not a launched token.

Errors:

| Status | Body |
| --- | --- |
| 400 | `{ "error": "Unknown chain" }` or `{ "error": "Invalid address" }` |
| 502 | `{ "error": "Token snapshot unavailable" }` |
