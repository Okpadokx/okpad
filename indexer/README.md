# OKPad indexer

Event indexing artifacts for the OKPad deployment on **X Layer Mainnet (chain 196)**.

- Factory deployment block: `79646597`
- `DirectLaunchFactory`: `0x404d34F44eE7774d87b2de1F67553b3B94b756bc`
- `FeeRouter`: `0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A`
- `LpLocker`: `0xF843eB7764B600ed269A7268eAAf5148449ABa79`
- `TaxRouter`: `0x9916b85f6fcf412290fBc3Fd3262d510727da922`

`config.yaml` lists the contracts, RPC endpoints, start block, and event signatures.
`schema.graphql` describes the token, fee-route, and protocol-stats entities.
`src/handlers.ts` reduces decoded logs into those entities and rejects fee routes that do not match the 70/10/20 split.

The handlers are pure. They expect events in chain order and assume `TokenLaunched` is observed before `QuotedLaunch` and `PositionLocked` for the same token, which is the order emitted by `DirectLaunchFactory`.
