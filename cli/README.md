# @okpad/cli

Developer CLI for **OKPad**, the direct-to-Uniswap launchpad on **X Layer Mainnet (chain 196)**. It is built on [`@okpad/sdk`](../sdk) and only uses read-only RPC calls. `okpad launch` is **dry-run only**: it prints the exact unsigned calldata and never signs, holds keys, or broadcasts.

Every command accepts `--json` for scripts and AI agents. JSON output starts with `"ok": true|false`, and bigints are decimal strings.

> **Not published on npm:** Build `@okpad/cli` from source in this repository.

## Install & build (from source)

```bash
cd cli
npm ci
npm run build        # builds ../sdk first, then cli/dist
node dist/index.js --help
# or link the binary
npm link             # then: okpad --help
```

Requires Node.js 20+. Install the SDK dependencies first with `cd sdk && npm ci` from the repository root.

## Commands

| Command | What it does | Network |
| --- | --- | --- |
| `okpad quotes [--json]` | Lists quote pairs from live `DirectLaunchFactory.allowedQuotes` / `quoteConfig` with decimals and the three starting market-cap presets | live read |
| `okpad tokens [--limit N] [--json]` | Lists tokens launched through `DirectLaunchFactory`, newest first, with quote, extra tax, LP lock, and dividend mode | live read |
| `okpad token <address> [--json]` | Inspects one token: pool, LP NFT id and lock status in `LpLocker`, quote, extra tax, starting market cap, dividend pool | live read |
| `okpad fee-router [--json]` | Reads live `FeeRouter` state: 70/10/20 splits, totals, OKB and quote buyback reserves, `mainToken` status | live read |
| `okpad dividends <token> [--json]` | Checks `HolderDividendFactory` (`predictPool`, `poolOf`) and whether the token's fee recipient is its dividend pool (100% of the creator share to holders) | live read |
| `okpad v2-validate --anti-snipe <off\|3s\|20s\|60s> --buy-tax-bps <n> --sell-tax-bps <n> [--holder-dividends] [--json]` | Validates a planned V2 launch config with `validateV2LaunchConfig` and prints the anti-snipe LP-fee decay curve | offline |
| `okpad launch --dry-run ... [--json]` | Validates launch inputs and prints the unsigned `launchQuoted` calldata and target `DirectLaunchFactory` | offline (live reads only with `--creator` or `--check-live`) |

Global options: `--json`, `--rpc <url>` (or `OKPAD_RPC_URL`), `--help`, `--version`. The CLI checks that the RPC reports chain id 196 and falls back from `https://rpc.xlayer.tech` to `https://xlayerrpc.okx.com`.

Exit codes: `0` success, `1` usage or RPC error, `2` validation failed (invalid V2 config or launch inputs).

## Examples

The outputs below show the format. The contract addresses are the current V1.6 ones. Tokens, blocks and amounts come from a run on Dec 29, 2026, before V1.6, so yours will differ.

### `okpad tokens --limit 3`

```text
OKPad launched tokens — X Layer Mainnet (chain 196), block 79795517
DirectLaunchFactory 0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe: tokenCount=1, showing 1 (newest first)

#  Symbol  Token                                       Quote  Tax bps  LP locked  Dividends  Created (UTC)
-  ------  ------------------------------------------  -----  -------  ---------  ---------  --------------------
0  V14STD  0x43D04e777669482C51401BF3305a585F4839e4a0  OKB    0        yes        creator    2026-12-29T16:19:19Z
```

### `okpad quotes --json` (excerpt)

```json
{
  "ok": true,
  "chainId": 196,
  "factory": "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  "allowedQuoteCount": "29",
  "enabledCount": 29,
  "quotes": [
    {
      "index": 0,
      "address": "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
      "symbol": "OKB",
      "category": "native",
      "allowed": true,
      "decimals": 18
    }
  ]
}
```

### `okpad fee-router`

```text
OKPad FeeRouter — X Layer Mainnet (chain 196), block 79795519
FeeRouter              0x8F8C14014d215aD892454F93cfbb925073b1B8cF
Split                  creator 7000 bps (70%) / treasury 1000 bps (10%) / buyback 2000 bps (20%) of 10000
Platform treasury      0x3679a78B588e75877017875Da74ea62ea966239A
Locker                 0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64
TaxRouter              0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D
Wiring locked          yes (tax router locked: yes)
Total fees collected   0.001049 OKB (1049999999999999 wei)
Creator accrued        0.000735 OKB
Treasury accrued       0.000104 OKB
Treasury unclaimed     0.000104 OKB
Buyback reserve (OKB)  0.000209 OKB pending (209999999999999 wei)
Buyback spent          0 OKB; main token burned 0
Main token             unset (0x0000000000000000000000000000000000000000)
Buyback status         mainToken is not locked; buyback reserves accumulate and cannot be spent until setAndLockMainToken()

Quote buyback reserves: none pending.
```

### `okpad token <address>`

```bash
okpad token 0x43D04e777669482C51401BF3305a585F4839e4a0
```

```text
OKPad token V14STD — X Layer Mainnet (chain 196), block 79795521
Name              V14 Std Smoke (V14STD)
Token             0x43D04e777669482C51401BF3305a585F4839e4a0
Creator           0xf9CA8656f11e9F867363fD42A737C6837244bA1A
Fee recipient     0xf9CA8656f11e9F867363fD42A737C6837244bA1A
Created           2026-12-29T16:19:19Z (1798561159)
Metadata URI      (none)
Pool              0xd09DD4B15445e0feCae3b0E912352Db09a499a94 (token is token0)
LP NFT id         99915
LP locked         yes (LpLocker 0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64 holds position 99915; NFT owner 0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64)
Quote             OKB 0xe538905cf8410324e03A5A23C1c177a474D59b2b (18 decimals)
Extra tax         0 bps (0%) on buys and sells
Starting MC       32 OKB
Holder dividends  disabled (creator share to fee recipient); predicted pool 0x01F68b4728436C0DCdC1095a9715F2F1024436b1; deployed no
```

### `okpad dividends <token>`

```bash
okpad dividends 0x43D04e777669482C51401BF3305a585F4839e4a0 --json
```

Returns `holderDividendsEnabled`, `predictedPool`, `deployedPool`, and the token's `feeRecipient`. A token is 100%-to-holders when its fee recipient equals its predicted `HolderDividendPool`.

### `okpad v2-validate`

```bash
okpad v2-validate --anti-snipe 20s --buy-tax-bps 100 --sell-tax-bps 200 --holder-dividends
```

```text
OKPad V2 launch config: VALID
Anti-snipe        Medium20s (20s decay window)
Buy tax           100 bps
Sell tax          200 bps
Holder dividends  on: 100% of the 70% creator share to holders
LP fee            base 3000 pips, launch 500000 pips
Quote             OKB 0xe538905cf8410324e03A5A23C1c177a474D59b2b

Anti-snipe decay curve (LP fee vs seconds since launch):
Seconds  Fee (pips)  Fee (%)
-------  ----------  -------
0        500000      50
5        375750      37.575
10       251500      25.15
15       127250      12.725
20       3000        0.3
21       3000        0.3
```

V2 is source-only and is not deployed to Mainnet. Optional: `--base-fee-pips`, `--launch-fee-pips`, `--launch-token`, `--quote`, `--tick-spacing`, `--sqrt-price-x96`. Fields you leave out use validation-only defaults (base 3000 pips, launch 500000 pips when anti-snipe is on, tick spacing 60, sqrt price 2^96, placeholder launch token).

### `okpad launch --dry-run`

```bash
okpad launch --dry-run --name "My Token" --symbol MTK \
  --salt 0x0101010101010101010101010101010101010101010101010101010101010101
```

```text
OKPad launch dry-run (unsigned — nothing was signed or broadcast)
Target         0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe (DirectLaunchFactory)
Chain          X Layer Mainnet (196)
Value          10000000000000000 wei (0.01 OKB)
Function       launchQuoted
Name / symbol  My Token / MTK
Quote          OKB 0xe538905cf8410324e03A5A23C1c177a474D59b2b
Preset         0
Extra tax      0 bps
Fee recipient  0x0000000000000000000000000000000000000000 (defaults to creator)
Salt           0x0101010101010101010101010101010101010101010101010101010101010101
Calldata       0xf6be8246...
```

To route the creator share to holders, add `--holder-dividends`. The CLI sets `feeRecipient` to the `HolderDividendFactory` (read from `DirectLaunchFactory.dividendFactory()` when it connects to the chain), and the factory deploys and attaches the token's `HolderDividendPool` in the launch transaction. Adding `--creator <address>` also predicts the token address and its dividend pool for display. Running `okpad launch` without `--dry-run` is refused, and private-key flags are rejected.

Other launch options: `--metadata-uri <uri>`, `--preset <0|1|2>`, `--quote <symbol|address>`, `--extra-tax-bps <n>` (0–500), `--fee-recipient <address>`, `--min-tokens-out <wei>`, `--initial-okb-buy-wei <wei>` (OKB only), and `--quote-buy-amount <units>` (initial buy pulled from the creator). Add `--check-live` to verify that the quote is enabled and to read the live launch fee.

```bash
okpad launch --dry-run --name "My Token" --symbol MTK --quote USDC --preset 0 --check-live
```

## Tests

```bash
npm test             # build + unit tests (offline)
OKPAD_CLI_LIVE=1 npm test  # include the optional live CLI test
npm run smoke:live   # live read-only smoke test against X Layer Mainnet 196
```

The live smoke test compares `quotes`, `tokens`, `token`, `fee-router`, and `dividends` output with direct RPC reads and checks the dry-run launch target. It never sends a transaction.
