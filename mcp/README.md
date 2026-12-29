# @okpad/mcp — OKPad Agent MCP Server

A zero-dependency-bloat [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI agents (Claude Desktop, Cursor, and any MCP client) read live OKPad state on **X Layer Mainnet (chain 196)** and build **unsigned** launch and Holder Dividends transactions through `@okpad/sdk`.

The server speaks standard JSON-RPC 2.0 over stdio (`initialize`, `ping`, `tools/list`, `tools/call`). It accepts newline-delimited JSON (the MCP stdio transport) and Content-Length framed messages. It never holds keys, never signs, and never sends transactions.

> **Not published on npm:** Build `@okpad/mcp` from source in this repository.

## Build from source

```bash
cd mcp
npm install
npm run build   # builds ../sdk first, then compiles mcp/src -> mcp/dist
npm test
```

## MCP client configuration

Claude Desktop (`claude_desktop_config.json`) or Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "okpad": {
      "command": "node",
      "args": ["/absolute/path/to/okpad/mcp/dist/index.js"]
    }
  }
}
```

Optional environment variable: `OKPAD_RPC_URL` sets a preferred X Layer RPC. Reads fail over from `https://rpc.xlayer.tech` to `https://xlayerrpc.okx.com`, and every endpoint is checked to report chain id `196`.

## Tools

| Tool | What it does | Live RPC |
| --- | --- | --- |
| `okpad_list_quotes` | Lists the 29 verified X Layer quote pairs, filterable by `native`, `stable`, `bluechip`, `xstock` | No |
| `okpad_get_protocol_state` | `tokenCount`, `allowedQuoteCount`, `launchFeeOKB`, `totalFeesCollected`, `pendingBuybackOKB`, main token status, `HolderDividendFactory` address | Yes |
| `okpad_get_token` | Token info, pool, quote metadata, extra tax, LP NFT id and lock status in `LpLocker`, dividend pool status | Yes |
| `okpad_calculate_fee_split` | Exact 70/10/20 wei split, with binary `holderDividendsEnabled` routing | No |
| `okpad_predict_dividend_pool` | `HolderDividendFactory.predictPool(token)` plus deployment status | Yes |
| `okpad_build_launch_tx` | Validated unsigned `DirectLaunchFactory.launch` / `launchQuoted` payload (`to`, `data`, `value`, `chainId: 196`) | Only to report the predicted token and dividend pool |
| `okpad_build_dividend_tx` | Unsigned `claim` (holder fallback pull), `claimFor`, `batchClaimFor` (permissionless pushes to holders), or `syncRewards` (close the payout round) calldata for an automatic `HolderDividendPool`. Staking actions were removed | Only when resolving a pool from a token |
| `okpad_v2_calculate_antisnipe_fee` | OKPad V2 anti-snipe decay fee at any timestamp offset for `Off` / `Fast3s` / `Medium20s` / `Slow60s`, exactly as `OKPadV2Hook.quoteEffectiveFeePips` (pips, bps, percent, optional per-second curve) | No |
| `okpad_v2_validate_launch_config` | Validates a full OKPad V2 launch config: buy/sell tax caps (<= 500 bps), 32-wallet exempt list, anti-snipe mode, fee pips, partner fee, modular `antiMev` / `autoBurn` / `deepenLp` flags, and binary Holder Dividends | No |
| `okpad_get_dividend_pool` | Live dividend pool state for a launch `token` or `pool`, with fee sharing status, rounds paid, last round amount, amount waiting for the next round, eligible balance, and pending dividends for an optional holder `account` | Yes |
| `okpad_get_pool_market_stats` | 24h volume, price change, transaction counts, and latest price for a Uniswap V3 `pool` from GeckoTerminal; optional recent trades | GeckoTerminal API |

## OKPad V2 anti-snipe decay

OKPad V2 is planned and source-only; it is not deployed to Mainnet. It is designed for the Uniswap V4 `PoolManager` on X Layer Mainnet (196). The launch fee is a Uniswap V4 dynamic LP fee in pips (1e-6). For an enabled mode the fee starts at `launchFeePips` and decays linearly to `baseFeePips` over 3s, 20s, or 60s:

```
effectiveFeePips = baseFeePips + (launchFeePips - baseFeePips) * (duration - elapsed) / duration
```

`Off`, exempt wallets, and elapsed time at or past the window all return `baseFeePips`. Integer division truncates exactly as the contract does.

## Holder Dividends rule

Holder Dividends are binary (all-or-nothing). When enabled, the launch `feeRecipient` is the `HolderDividendFactory`: `DirectLaunchFactory` deploys and attaches the token's deterministic `HolderDividendPool` in the same transaction, so **100% of the 70% creator share** goes to holders automatically, paid in rounds based on how much and how long they hold (no staking). `predictedDividendPool` is still reported in the plan but is no longer used as the `feeRecipient`, and offline dividend launches no longer require it. The 10% treasury and 20% buyback & burn shares are unchanged. There is no partial split.

## Example

Run from `mcp/` after building:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"okpad_get_protocol_state","arguments":{}}}' \
  | node dist/index.js
```

Every tool result is returned both as JSON text in `content[0].text` and as `structuredContent`. Bigints are serialized as decimal strings.
