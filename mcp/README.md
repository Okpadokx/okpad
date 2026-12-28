# @okpad/mcp — OKPad Agent MCP Server

A zero-dependency-bloat [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI agents (Claude Desktop, Cursor, and any MCP client) read live OKPad state on **X Layer Mainnet (chain 196)** and build **unsigned** launch and Holder Dividends transactions through `@okpad/sdk`.

The server speaks standard JSON-RPC 2.0 over stdio (`initialize`, `ping`, `tools/list`, `tools/call`). It accepts newline-delimited JSON (the MCP stdio transport) and Content-Length framed messages. It never holds keys, never signs, and never sends transactions.

## Build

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
| `okpad_list_quotes` | Lists the 32 verified X Layer quote pairs, filterable by `native`, `stable`, `bluechip`, `xstock` | No |
| `okpad_get_protocol_state` | `tokenCount`, `allowedQuoteCount`, `launchFeeOKB`, `totalFeesCollected`, `pendingBuybackOKB`, main token status, `HolderDividendFactory` address | Yes |
| `okpad_get_token` | Token info, pool, quote metadata, extra tax, LP NFT id and lock status in `LpLocker`, dividend pool status | Yes |
| `okpad_calculate_fee_split` | Exact 70/10/20 wei split, with binary `holderDividendsEnabled` routing | No |
| `okpad_predict_dividend_pool` | `HolderDividendFactory.predictPool(token)` plus deployment status | Yes |
| `okpad_build_launch_tx` | Validated unsigned `DirectLaunchFactory.launch` / `launchQuoted` payload (`to`, `data`, `value`, `chainId: 196`) | Only when Holder Dividends need live prediction |
| `okpad_build_dividend_tx` | Unsigned `stake`, `unstake`, `claimAll`, or `syncRewards` calldata for a `HolderDividendPool` | Only when resolving a pool from a token |

## Holder Dividends rule

Holder Dividends are binary (all-or-nothing). When enabled, the launch `feeRecipient` is the token's deterministic `HolderDividendPool`, so **100% of the 70% creator share** goes to stakers. The 10% treasury and 20% buyback & burn shares are unchanged. There is no partial split.

## Example

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"okpad_get_protocol_state","arguments":{}}}' \
  | node dist/index.js
```

Every tool result is returned both as JSON text in `content[0].text` and as `structuredContent`. Bigints are serialized as decimal strings.
