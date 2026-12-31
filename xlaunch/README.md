# X launch service

This service launches a coin when someone posts `@okpadfamily launch <name> <TICKER>` and optionally attaches an image. It is **after launch** work and stays off unless `XLAUNCH_ENABLED=on`.

It reuses the off-chain `predictToken` copy and the `0C0C` salt miner. Tests mock the X API. They do not use real X credentials and they do not post.

## Claim path

A source X post may belong to anyone. The launch flow does not require ownership of the source account.

V1.6 sets `feeRecipient` at launch and cannot change it later. `FeeRouter.claimCreatorFees` pays only `msg.sender`. The proposed launcher wallet would therefore receive and hold creator fees until payout to the linked wallet.

1. The launcher wallet is the creator and the `feeRecipient`.
2. Creator fees accrue to that wallet as a pending claim for the X user.
3. The X user links a wallet on okpad.family by signing an `OKPad X launch claim` message that names okpad.family and the time.
4. The claim API saves that link. It reports success only after the save. If storage is missing, it returns an error and no wallet is linked.
5. After the link is saved, the launcher wallet claims the fees and sends them to the linked wallet.

Paid launches stay off while `CLAIM_STORAGE_READY` is false. Before enabling launches, keep durable claim storage connected, define the payout destination and reconciliation flow, and test that a successful link is persisted and can be recovered after restart. The source post and payout destination are separate fields.

## Abuse cases and defenses

| Case | Defense |
|---|---|
| Mention spam | One launch per X user per hour, three per day. Each post id is handled once. |
| Look-alike or banned names | Name and ticker checks reject OKPad impersonation and well-known coins. Ticker must be 1 to 12 letters or digits. Name is at most 32 bytes. |
| Many launches draining gas | The launcher wallet pays the launch fee and gas. A daily spend cap of 0.5 OKB stops further launches. Each launch reserves 0.02 OKB against that cap. |
| Who pays gas | The launcher wallet pays. The X user does not sign a chain transaction to launch. |
| Replay of an old mention | Seen post ids are stored and skipped. |
| Feature left on by mistake | `XLAUNCH_ENABLED` is off unless set to `on`. |

## Tests

```
cd xlaunch && npm ci && npm test
```

The fork test starts anvil against `https://rpc.xlayer.tech` when `anvil` is on `PATH`.
