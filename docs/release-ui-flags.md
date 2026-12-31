# Website release flags

New website features remain off by default. Set the relevant public build variable to the exact value `true` in an approved preview to test it. Rebuild after changing a value. These variables are public and must never contain secrets.

| Variable | Effect |
| --- | --- |
| `NEXT_PUBLIC_OKPAD_ZH_ENABLED` | Enables Chinese routes, language selection and Chinese alternate links. |
| `NEXT_PUBLIC_OKPAD_CLAIM_ALL_ENABLED` | Enables one action to start sequential claims across eligible pools. Each pool may still require a wallet confirmation. |
| `NEXT_PUBLIC_OKPAD_PAIR_ADDRESS_ENABLED` | Enables pasted-address lookup in the pair picker. Only listed pairs can be selected. |

An unset value or any value other than `true` keeps the feature off. Review the preview and its checks before the owner approves any production settings change. No contract or keeper settings are changed by these flags.

## Verification

- Run the web tests, lint and build in CI.
- The Chinese browser preview workflow enables Chinese for its isolated test and checks navigation, canonical URLs and saved language.
- Check wallet confirmations and partial failures with test wallets before enabling multi-pool claims.
- Check listed, unavailable and incomplete addresses in the pair picker. Adding a new pair requires separate contract and owner approval.
