# OKPad indexer

TypeScript event indexer for the OKPad deployment on **X Layer Mainnet (chain 196)**.

It scans `eth_getLogs` from the `DirectLaunchFactory` deployment block, decodes protocol events,
and writes a structured JSON checkpoint containing the cursor, every decoded event, the derived
token / quote / dividend-pool records, and aggregate stats. It is read-only and never signs or sends transactions.

## Indexed contracts

| Contract | Address | Events |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe` | `TokenLaunched`, `QuotedLaunch`, `QuoteConfigured`, `InitialBuy`, `InitialQuoteBuy`, `LaunchFeeUpdated`, `OwnershipTransferred` |
| `FeeRouter` | `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` | `FeeRouted`, `QuoteFeeRouted`, `CreatorFeesClaimed`, `CreatorQuoteFeesClaimed`, `TreasuryFeesClaimed`, `TreasuryQuoteFeesClaimed`, `BuybackAccumulated`, `BuybackAndBurn`, `MainTokenLocked`, `WiringLocked`, `TaxRouterLocked`, `OwnershipTransferred` |
| `LpLocker` | `0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64` | `FactorySet`, `PositionLocked`, `FeesCollected`, `QuoteFeesCollected`, `TokenFeesPending`, `OwnershipTransferred` |
| `TaxRouter` | `0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D` | `TaxedBuy`, `TaxedSell` |
| `HolderDividendFactory` | `0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7` | `PoolDeployed` |

Event names and signatures match `abis/*.json` and `contracts/src/`. The factory records quote
allow-listing with `QuoteConfigured(address indexed quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)`;
there is no `QuoteAllowed` event.

- Start block: `79879987` (V1.6 deployment block; `FeeRouter` was created in this block, `DirectLaunchFactory` in block `79879994`). Unless `INDEXER_START_BLOCK` is set, the scan starts at the V1.5 deployment block (79,809,137), because V1.5 contracts are indexed too
- RPC endpoints: `https://rpc.xlayer.tech`, `https://xlayerrpc.okx.com`

## Usage

```bash
cd indexer
npm ci
npm run build
npm test
npm run sync:once
npm run status
```

`npm run sync:once` catches up to the confirmed chain head once, writes `data/state.json`, and prints a JSON
summary (block range, new events, indexed tokens, stats, RPC usage). Running it again resumes from the
stored cursor. Pass `--reset` to rescan from the start block:

```bash
node dist/cli.js sync --once --reset
node dist/cli.js sync --once --to-block 79700000 --state ./data/custom.json
node dist/cli.js status
```

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `XLAYER_RPC_URLS` | `https://rpc.xlayer.tech,https://xlayerrpc.okx.com` | Comma-separated RPC endpoints, tried in order with failover |
| `INDEXER_START_BLOCK` | V1.5 deployment block (79,809,137) | First block to scan. The default includes V1.5 tokens |
| `INDEXER_CHUNK_SIZE` | `100` | Blocks per `eth_getLogs` request (public X Layer endpoints reject ranges above 100) |
| `INDEXER_CONFIRMATIONS` | `2` | Blocks to stay behind the head |
| `INDEXER_STATE_PATH` | `data/state.json` | Checkpoint file |
| `INDEXER_RPC_TIMEOUT_MS` | `20000` | Per-request timeout |
| `INDEXER_MAX_RETRIES` | `4` | Full failover rounds before giving up |

## Design

- **Chunked scanning with adaptive range.** Logs are fetched in block ranges of `INDEXER_CHUNK_SIZE`. If an
  endpoint reports that the range or result set is too large, the range is halved and retried, and it grows
  back toward the configured size after a streak of successful requests.
- **Multi-RPC failover.** Each request tries the last healthy endpoint first, then the others, with timeouts
  and exponential backoff between rounds. Range-limit errors are returned to the scanner instead of being
  retried as endpoint failures.
- **Cursor checkpointing.** After every fetched range the state is written to a temp file and renamed over
  the checkpoint, so an interrupted run resumes from the last fully processed block. Events are
  deduplicated by `txHash-logIndex`.
- **Reorg handling.** The checkpoint stores the hash of the last processed block. If that hash no longer
  matches the chain, the indexer drops events from the last 20 blocks and rescans them.
- **Chain-order quirks.** `LpLocker.PositionLocked` is emitted before `DirectLaunchFactory.TokenLaunched` in
  the same launch transaction, so derived token records apply launches first.

## Output (`data/state.json`)

```json
{
  "version": 1,
  "network": "xlayer",
  "chainId": 196,
  "startBlock": 0,
  "cursor": { "lastBlock": 0, "lastBlockHash": "0x...", "updatedAt": "..." },
  "tokens": [{ "address": "0x...", "symbol": "...", "quote": "0x...", "extraTaxBps": 0, "lpLocked": true }],
  "quotes": [{ "quote": "0x...", "allowed": true, "decimals": 18 }],
  "dividendPools": [{ "launchToken": "0x...", "pool": "0x..." }],
  "events": [{ "id": "0x...-12", "contract": "FeeRouter", "eventName": "FeeRouted", "args": {} }],
  "stats": { "tokenCount": 0, "eventCount": 0, "eventsByName": {}, "feeRoutedOkbWei": "0" }
}
```

All amounts are decimal strings in wei. `data/` is git-ignored.

## Existing artifacts

`config.yaml`, `schema.graphql` and `src/handlers.ts` describe the earlier indexing spec. The TypeScript
indexer builds on the same addresses, start block and entity model.

## Tests

`npm test` compiles the sources and runs unit tests with the Node.js test runner: log decoding against
historical V1 mainnet logs (`test/fixtures/mainnet-logs.json`, with emitter addresses remapped to V1.1),
chunking and adaptive ranges, RPC failover and
retries, derived state, deduplication, checkpoint persistence, resume, reset, wrong-chain rejection and
reorg rollback. The tests use an in-memory RPC and do not need network access.
