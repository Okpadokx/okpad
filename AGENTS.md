# Agent guide for OKPad

OKPad is a token launchpad on X Layer (chain 196). The V1.6 core contracts are deployed on mainnet and final (`deployments/xlayer-196-v1-6.json`). New launches on the live site use V1.6. V1.5 stays live for tokens already launched on it.

## Workflow
- Base new work on `claude/release-next` (release work) or `develop` (everything else). One feature or fix per branch, one small PR per branch.
- Commit as `kairo-dev <374453359+Okpadokx@users.noreply.github.com>`.
- CI must be green. Never merge to `main`, never deploy contracts, never change the live site or Vercel settings. The owner approves those separately.
- New features live in add-on contracts or the site. Do not change the V1.6 core contracts.
- Ship new features behind a flag, off by default.
- Never commit secrets, private keys, `.env` files or local-only overlays.

## Build and test
- All: `npm test` (runs `make test`: contracts, SDK, manifests).
- Contracts: `make test-contracts` (Foundry; `forge test`).
- Web: `cd web && npm ci && npm run typecheck && npm run build`; ABI check `npm run check:abi`.
- SDK / MCP / CLI / keeper: `cd <pkg> && npm ci && npm run typecheck && npm test`.
- Docs and addresses: `npm run verify:docs`, `npm run verify:manifests`.
- Add a regression test for every bug fix; it must fail without the fix.

## Writing
- Plain, short, neutral wording in code, commits, PRs and comments.
- Do not name other launchpads, competitors, AI tools or people in the repo or on GitHub, and do not refer to the owner by name.

## UI rules
- Flat, clean, typographic layouts.
- No colored or pulsing status dots, no pill or boxed badges around nav labels, no rounded card wrappers around page headers, no rows of stat pills, no numbered uppercase colored section kickers.
- Must work well on phones.

## Review guidelines
- Flag as P0: anything that can lose user funds, wrong fee math, missing access control, secrets in code, changes to V1.6 core contracts.
- Flag as P1: missing tests for changed behavior, console errors or failed network requests in the web app, broken mobile layout, UI rule violations above.
