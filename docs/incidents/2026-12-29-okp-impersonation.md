# Incident: impersonation token "OkPad" (OKP), December 29, 2026

## Summary

On December 29, 2026 at 23:43:17 UTC (6:43:17 PM ET), a wallet that is not operated by OKPad launched a token named **OkPad** with the ticker **OKP** on OKPad. The token's metadata links to the official OKPad X account (`https://x.com/OKPadfamily`) and to `https://okpad.family/`, so it can be mistaken for an official OKPad token.

**OKPad has no official token.** This token is not created, endorsed or operated by OKPad.

The token is hidden from OKPad lists and search, and its token page shows an "unofficial token" notice. Its trading volume, fees and revenue stay included in OKPad's aggregate statistics. The token itself still exists on X Layer and can be read on-chain.

## Addresses

| Item | Address |
| --- | --- |
| Token "OkPad" (OKP) | [`0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000`](https://www.okx.com/web3/explorer/xlayer/address/0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000) |
| Creator wallet | [`0x68F40ECF23b25c92E54F80d02Ab60deB8f0E01c6`](https://www.okx.com/web3/explorer/xlayer/address/0x68F40ECF23b25c92E54F80d02Ab60deB8f0E01c6) |
| Uniswap V3 pool (OKP/WOKB) | [`0x3Fb10AD373655C5aa1E1A27EadFE4e27C0c7b986`](https://www.okx.com/web3/explorer/xlayer/address/0x3Fb10AD373655C5aa1E1A27EadFE4e27C0c7b986) |
| Launch factory | [`0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529`](https://www.okx.com/web3/explorer/xlayer/address/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |

Token settings read on-chain: name `OkPad`, symbol `OKP`, creator tax 3% (300 bps), creator and fee recipient both the creator wallet above.

Metadata stored on the token:

```json
{"description":"launch & trade on x layer.","twitter":"https://x.com/OKPadfamily","telegram":"","website":"https://okpad.family/"}
```

## Creator wallet activity

All values below were read from X Layer Mainnet (chain 196) through `https://rpc.xlayer.tech` (`eth_getLogs`, `eth_getTransactionByHash`, `eth_getBlockByNumber`, `eth_call`).

| Time (UTC) | Time (ET) | Block | Transaction | What happened | OKP amount |
| --- | --- | --- | --- | --- | --- |
| 2026-12-29 23:43:17 | 6:43:17 PM | 79818761 | [`0x87cab7537b6ee954c7d037e769557b5c648158544c4b34e19210aa1571e489eb`](https://www.okx.com/web3/explorer/xlayer/tx/0x87cab7537b6ee954c7d037e769557b5c648158544c4b34e19210aa1571e489eb) | Launch by the creator wallet, with a buy in the same transaction. The creator wallet received OKP from the pool. | 9,813,618.564195981311811845 received |
| 2026-12-29 23:47:29 | 6:47:29 PM | 79819013 | [`0xdacfd7e2df77ab828a55d24ad250d21eff40ce98a2de40681da78e6fd4c461c4`](https://www.okx.com/web3/explorer/xlayer/tx/0xdacfd7e2df77ab828a55d24ad250d21eff40ce98a2de40681da78e6fd4c461c4) | Creator wallet approved OKP spending. | none |
| 2026-12-29 23:47:38 | 6:47:38 PM | 79819022 | [`0x81cc1e49d0074b5f0e7da299ca0a989de89d1d814edbe85d841d6dc0e81253ec`](https://www.okx.com/web3/explorer/xlayer/tx/0x81cc1e49d0074b5f0e7da299ca0a989de89d1d814edbe85d841d6dc0e81253ec) | Creator wallet sold OKP into the pool. | 0.1 sold |
| 2026-12-29 23:48:51 | 6:48:51 PM | 79819095 | [`0x559d39db59f63fc46f8429d12be1ce2d934b0789663340ff1fb510a288487425`](https://www.okx.com/web3/explorer/xlayer/tx/0x559d39db59f63fc46f8429d12be1ce2d934b0789663340ff1fb510a288487425) | Creator wallet sold its remaining OKP into the pool. | 9,813,618.464195981311811845 sold |

The two sells add up to 9,813,618.564195981311811845 OKP, the same amount the creator wallet received at launch. The creator wallet's OKP balance at the time of writing is 0.

The launch transaction sent 1.01 OKB to the launch factory.

## Other activity

Between 23:43:17 and 23:48:07 UTC, three other wallets bought OKP and later sold it:

| Wallet | Buy transaction | Sell transaction |
| --- | --- | --- |
| `0xb8cd9b02a77d50a5180286631ee12ae18cd43926` | [`0x1aced859e342107b44f4ed0c07eb8e64f18e2d0111be7eff6a85a2092449ceee`](https://www.okx.com/web3/explorer/xlayer/tx/0x1aced859e342107b44f4ed0c07eb8e64f18e2d0111be7eff6a85a2092449ceee) (block 79818782) | [`0x54a40c96186ddc6843d38ba926f94db5a2d5b465b3d883bdab3485f267299484`](https://www.okx.com/web3/explorer/xlayer/tx/0x54a40c96186ddc6843d38ba926f94db5a2d5b465b3d883bdab3485f267299484) (block 79819051) |
| `0xafebad58f7f5ac039635bcb22d6077d19f3678ac` | [`0x437efd8d839a82cb2e3b07c8f0a77d9ac25dafe1bc13cac9f54a3547413e1a17`](https://www.okx.com/web3/explorer/xlayer/tx/0x437efd8d839a82cb2e3b07c8f0a77d9ac25dafe1bc13cac9f54a3547413e1a17) (block 79818807) | [`0x6f8e6024d56f9ce59adf07f753df656a3bc92da50e5cb3003dc0868b00c146cb`](https://www.okx.com/web3/explorer/xlayer/tx/0x6f8e6024d56f9ce59adf07f753df656a3bc92da50e5cb3003dc0868b00c146cb) (block 79819042) |
| `0xe643a4fe4818e43b86bad4b9bf1dd966aafed1ce` | [`0x2d596f8b31434b453b4245dbe8a214a1ab5fe7ca58dee283727cae1509f4ff54`](https://www.okx.com/web3/explorer/xlayer/tx/0x2d596f8b31434b453b4245dbe8a214a1ab5fe7ca58dee283727cae1509f4ff54) (block 79818852) | [`0x88599b2d64bb5cfba0e091ee8ed8cc2b3871415196ea9c292f98adf31a1bca2f`](https://www.okx.com/web3/explorer/xlayer/tx/0x88599b2d64bb5cfba0e091ee8ed8cc2b3871415196ea9c292f98adf31a1bca2f) (block 79819042) |

## Impersonation rule

A token launched on OKPad is treated as an impersonation (fake, unofficial) token when any of these is true:

1. Its name or ticker is "OKPad" or a close lookalike. Names and tickers are normalised first: Unicode NFKC, lower case, zero-width and accent characters removed, common lookalike characters mapped (`0` to `o`, `4` or `@` to `a`, Cyrillic and Greek lookalike letters to Latin), and every character other than `a`-`z` and `0`-`9` removed. After that, the token matches when the text contains `okpad`, or when the whole text is an adjacent-letter swap or a doubled letter of `okpad` (for example `kopad` or `okpadd`). Examples that match: `OkPad`, `OK PAD`, `0KP4D`, `OKPad Official`.
2. Its X link points to the official `@okpadfamily` account (profile, post, or a bare handle).
3. Its website link points to `okpad.family` or a subdomain of it.

To avoid false positives, near spellings that are not lookalikes, such as `OKP`, `OKPay`, `OKB Pad`, `Notepad`, `Pad` or `OKX`, are not matched by name alone. A description that mentions OKPad is not a link and does not match. A token is still matched when its ticker alone is not a lookalike but its name or links are, as with OKP above.

The rule is implemented in [`web/lib/impersonation.ts`](../../web/lib/impersonation.ts) and tested in [`web/lib/__tests__/impersonationTokens.test.ts`](../../web/lib/__tests__/impersonationTokens.test.ts). The OKP address is also recorded in `KNOWN_IMPERSONATION_TOKENS` as a backstop.

## How impersonation tokens are shown

| Surface | Impersonation tokens | Internal verification tokens (`HIDDEN_EXPLORE_TOKENS`) |
| --- | --- | --- |
| Explore, Trade picker, Leaderboard token list, profiles, search | Hidden | Hidden |
| Live trade tape | Hidden | Hidden |
| Token page | "Unofficial token" notice, no trading view | "Token not found" |
| Token API, market API, share card, comments | Not served | Not served |
| `/api/snapshot` token list | Included, so client-side totals can count it | Removed |
| Leaderboard Top Creators | Not ranked when the creator's only launches are impersonation tokens | Excluded |
| Aggregate stats: homepage totals and token count, `/api/metrics`, analytics, metrics snapshot, Leaderboard trader rankings | Counted | Excluded |

Hiding a token on the website does not change anything on-chain.
