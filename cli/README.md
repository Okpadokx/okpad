# @okpad/cli

Developer CLI for **OKPad**, the direct-to-Uniswap launchpad on **X Layer Mainnet (chain 196)**. It is built on [`@okpad/sdk`](../sdk) and only uses read-only RPC calls. `okpad launch` is **dry-run only**: it prints the exact unsigned calldata and never signs, holds keys, or broadcasts.

Every command accepts `--json` for scripts and AI agents. JSON output starts with `"ok": true|false`, and bigints are decimal strings.

## Install & build

```bash
cd cli
npm ci
npm run build        # builds ../sdk first, then cli/dist
node dist/index.js --help
# or link the binary
npm link             # then: okpad --help
```

Requires Node.js 20+.

## Commands

| Command | What it does | Network |
| --- | --- | --- |
| `okpad quotes [--json]` | Lists quote pairs from live `DirectLaunchFactory.allowedQuotes` / `quoteConfig` with decimals and the three starting market-cap presets | live read |
| `okpad tokens [--limit N] [--json]` | Lists tokens launched through `DirectLaunchFactory`, newest first, with quote, extra tax, LP lock, and dividend mode | live read |
| `okpad token <address> [--json]` | Inspects one token: pool, LP NFT id and lock status in `LpLocker`, quote, extra tax, starting market cap, dividend pool | live read |
| `okpad fee-router [--json]` | Reads live `FeeRouter` state: 70/10/20 splits, totals, OKB and quote buyback reserves, `mainToken` status | live read |
| `okpad dividends <token> [--json]` | Checks `HolderDividendFactory` (`predictPool`, `poolOf`) and whether the token's fee recipient is its dividend pool (100% of the creator share to holders) | live read |
| `okpad v2-validate --anti-snipe <off\|3s\|20s\|60s> --buy-tax-bps <n> --sell-tax-bps <n> [--holder-dividends] [--json]` | Validates a V2 launch config with `validateV2LaunchConfig` and prints the anti-snipe LP-fee decay curve | offline |
| `okpad launch --dry-run ... [--json]` | Validates launch inputs and prints the unsigned `launchQuoted` calldata and target `DirectLaunchFactory` | offline (live reads only with `--creator` or `--check-live`) |

Global options: `--json`, `--rpc <url>` (or `OKPAD_RPC_URL`), `--help`, `--version`. The CLI checks that the RPC reports chain id 196 and falls back from `https://rpc.xlayer.tech` to `https://xlayerrpc.okx.com`.

Exit codes: `0` success, `1` usage or RPC error, `2` validation failed (invalid V2 config or launch inputs).

## Examples

Outputs below were captured from live X Layer Mainnet on Dec 28, 2026. Block numbers and balances change over time.

### `okpad tokens --limit 3`

```text
OKPad launched tokens — X Layer Mainnet (chain 196), block 79692947
DirectLaunchFactory 0x6312F9f362d13fc18b1CD38ADECf451175b55b74: tokenCount=6, showing 3 (newest first)

#  Symbol   Token                                       Quote  Tax bps  LP locked  Dividends  Created (UTC)
-  -------  ------------------------------------------  -----  -------  ---------  ---------  --------------------
5  OKTAX3   0x28130bD14797Ae344988b454aD489382fB7c0267  OKB    300      yes        creator    2026-12-28T03:22:44Z
4  OKRECIP  0xB751991bdcf4e8244bf24D047Ca280051C83d8b6  OKB    0        yes        creator    2026-12-28T03:22:24Z
3  OKTAX2   0x049F4c038F6F9D813Bfcffa6E63f656318072526  OKB    200      yes        creator    2026-12-28T03:22:22Z
```

### `okpad quotes --json` (excerpt)

```json
{
  "ok": true,
  "chainId": 196,
  "factory": "0x6312F9f362d13fc18b1CD38ADECf451175b55b74",
  "allowedQuoteCount": "32",
  "enabledCount": 32,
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
FeeRouter              0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87
Split                  creator 7000 bps (70%) / treasury 1000 bps (10%) / buyback 2000 bps (20%) of 10000
Platform treasury      0x3679a78B588e75877017875Da74ea62ea966239A
Locker                 0xA4863CAFbD7B000920481DE217A37bF024D1AD30
TaxRouter              0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed
Wiring locked          yes (tax router locked: yes)
Total fees collected   0.001137 OKB (1137310470743861 wei)
Creator accrued        0.000796 OKB
Treasury accrued       0.000113 OKB
Treasury unclaimed     0.000113 OKB
Buyback reserve (OKB)  0.000227 OKB pending (227462094148771 wei)
Buyback spent          0 OKB; main token burned 0
Main token             unset (0x0000000000000000000000000000000000000000)
Buyback status         mainToken is not locked; buyback reserves accumulate and cannot be spent until setAndLockMainToken()

Quote buyback reserves: none pending.
```

### `okpad token <address>`

```bash
okpad token 0xa16212393AA7C060fb468999bafF4f9fF3d8EC78
```

```text
Name              OKPad Tax 1 Test (OKTAX1)
Token             0xa16212393AA7C060fb468999bafF4f9fF3d8EC78
Pool              0x5eC0d8C2E1BcC07830ee96e8DdDDC1b53cd8635C (token is token0)
LP NFT id         97487
LP locked         yes (LpLocker 0xA4863CAFbD7B000920481DE217A37bF024D1AD30 holds position 97487; NFT owner 0xA4863CAFbD7B000920481DE217A37bF024D1AD30)
Quote             OKB 0xe538905cf8410324e03A5A23C1c177a474D59b2b (18 decimals)
Extra tax         100 bps (1%) on buys and sells
Starting MC       32 OKB
Holder dividends  disabled (creator share to fee recipient); predicted pool 0x00a5D6f1042024f8C3c7eC0e50a0F7d3dC7FA649; deployed no
```

### `okpad dividends <token>`

```bash
okpad dividends 0xa16212393AA7C060fb468999bafF4f9fF3d8EC78 --json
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

Optional: `--base-fee-pips`, `--launch-fee-pips`, `--launch-token`, `--quote`, `--tick-spacing`, `--sqrt-price-x96`. Fields you leave out use validation-only defaults (base 3000 pips, launch 500000 pips when anti-snipe is on, tick spacing 60, sqrt price 2^96, placeholder launch token).

### `okpad launch --dry-run`

```bash
okpad launch --dry-run --name "My Token" --symbol MTK \
  --salt 0x0101010101010101010101010101010101010101010101010101010101010101
```

```text
OKPad launch dry-run (unsigned — nothing was signed or broadcast)
Target         0x6312F9f362d13fc18b1CD38ADECf451175b55b74 (DirectLaunchFactory)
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

To route the creator share to holders, add `--creator <address> --holder-dividends`. The CLI then reads `predictToken` and `predictPool` on-chain and sets `feeRecipient` to the predicted dividend pool. Running `okpad launch` without `--dry-run` is refused, and private-key flags are rejected.

## Tests

```bash
npm test             # build + unit tests (offline)
npm run smoke:live   # live read-only smoke test against X Layer Mainnet 196
```

The live smoke test compares `quotes`, `tokens`, `token`, `fee-router`, and `dividends` output with direct RPC reads and checks the dry-run launch target. It never sends a transaction.
