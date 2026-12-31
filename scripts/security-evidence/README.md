# Security evidence (internal verification)

`make security-evidence` regenerates internal verification evidence for the deployed OKPad V1.6 contracts on X Layer Mainnet (196). It records:

- the commit SHA, branch, working-tree state, and tool versions (forge, cast, node, solc)
- the live source-parity check from `scripts/verify-live-mainnet.mjs` (Sourcify `exact_match` plus byte-for-byte comparison with `contracts/src`)
- keccak256 hashes of the runtime bytecode of the six live contracts in `deployments/xlayer-196.json`, with the block number
- the full non-fork Foundry suite (`forge test --no-match-path "*Fork*"`), and with `FORK=1` the X Layer fork suites (`forge test --match-path "*Fork*" --fork-url ...`)
- a check of `risk-test-map.json`, which maps each item in `docs/security/threat-model.md` to existing test names; every mapped test must exist and pass

## Run

```bash
git submodule update --init --recursive   # once, for contracts/lib
make security-evidence                   # non-fork suite
make security-evidence FORK=1            # also X Layer fork suites
make check-risk-map                      # offline: mapped tests exist in source
```

Requirements: Node.js 20+, Foundry (`forge`, `cast`), and network access to the X Layer RPC and Sourcify. Override the RPC with `XLAYER_RPC_URL`.

## Output

Written to `security-evidence/` (git-ignored):

| File | Contents |
| --- | --- |
| `evidence.json` | Machine-readable record of every check and every test result |
| `summary.md` | Pass/fail counts, code hashes, coverage totals, and SHA-256 of each artifact |
| `risk-to-test-map.md` | Generated risk-to-test page |
| `code-hashes.json` | Runtime code hashes of the six live contracts |
| `live-source-parity.log` | Output of the live source-parity check |
| `forge-non-fork.json`, `forge-fork.json` | Raw Foundry JSON results |

The command exits nonzero if any step fails, any test fails, or any mapped test is missing or did not pass. Fork-only mapped tests are reported as "not run" unless `FORK=1` is used.

## Risk-to-test map

`risk-test-map.json` lists each threat-model item with a coverage label:

- `covered`: existing tests exercise the mitigation or guarantee
- `partial`: existing tests exercise part of it; the note says what is missing
- `untested`: no existing test exercises it directly

V2 is out of scope. Update the map when tests are renamed or when the threat model changes; `make check-risk-map` fails if a mapped test no longer exists.
