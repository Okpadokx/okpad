# Pre-launch website and API review

Internal review of the OKPad website, its APIs, the keeper, and the launch and trade flow. Scope: `main` at `b4f5a7d`, live read-only checks of `https://okpad.family`, and the latest heads of #198, #199, #202, #213 and #214. `release/launch-candidate` did not exist when this was written. Chinese copy was checked on `feat/zh-current-release`. Pasted pair addresses were checked on `release/combined-ui-candidate`.

The review was split into six tracks and merged here: transaction building and address handling; XSS and CSP; the upload route; secrets and the bundle; npm audit plus headers; impersonator detection. Each track re-read the same sources. No track found a drain or a transaction-swap path.

No load test was run. No contract was changed. No mainnet transaction was sent.

Tracker: #207, row S2.

## Critical

No path was found that makes the site build a transaction to a wrong contract, spender, or recipient, or that asks for an unlimited approval. Token pages for fake OKPad coins show an unofficial notice and do not serve a trade form.

The items below are the remaining launch risks. None of them is a confirmed drain.

## Findings

| Issue | Severity | Result | Test | Evidence |
| --- | --- | --- | --- | --- |
| Transaction swap via URL, API, pair picker, address paste, or token name | High if present | Holds on `main`. Trade and launch calls go through `lib/txGuard.ts`. The guard pins contract addresses, re-encodes calldata, checks recipient, and reads X Layer past this site's RPC. Launch `setup` links only pick a named preset. | `prelaunchWebReview.test.ts` (`wallet sends stay behind the transaction guard`, `launch links cannot set a fee wallet or a contract`); existing `txGuard.test.ts`, `walletCalls.test.ts` | `web/lib/txGuard.ts`, `web/lib/launchSetup.ts`. Live `/?next=https://evil.example` stays on the site. |
| Unlimited token approval | High if present | Holds. Approvals are the trade or launch amount, capped at `2^128`. | `prelaunchWebReview.test.ts` (`approvals cannot be unlimited`); `txGuard.test.ts` | `web/lib/trade.ts`, `MAX_APPROVAL` in `web/lib/txGuard.ts` |
| XSS through name, symbol, description, image, chat, Chinese copy | High if present | Holds on `main`. React text rendering, `cleanDisplayText`, metadata URL checks. Comments render `item.body` as text. Token descriptions render as `{meta.description}`. The only `dangerouslySetInnerHTML` is a fixed prefetch script. Chinese strings on `feat/zh-current-release` are catalog text; `<t0>` slots are filled with React nodes, not HTML strings. | `prelaunchWebReview.test.ts` (`token names, comments and image links cannot inject markup`); `tokenText.test.ts` | `web/lib/metadata.ts`, `web/components/TokenComments.tsx`, `web/components/TokenView.tsx`, `web/app/layout.tsx` |
| CSP gaps | Medium | Live policy is strict: nonce scripts, `frame-ancestors 'none'`, `object-src 'none'`. `img-src` allows any `https:` host and `data:`. `style-src` keeps `'unsafe-inline'` for Privy. #202 adds `worker-src 'self'` and `child-src` for Privy and WalletConnect. That is a small widening, needed for login. | `prelaunchWebReview.test.ts` (`page policy blocks framing and unexpected script`); #202 `csp.test.ts` | Live `/` CSP header, 31 Dec 2026. `web/lib/csp.ts` |
| Clickjacking | Medium | Holds. Live sends `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'`. | same CSP test | Live response headers |
| Open redirect | Medium | Holds. No `next` / `redirect` handler. `www.okpad.family` redirects to `https://okpad.family/`. | Live GET of `/?next=` and `/login?redirect=` | 200 on `/`, 404 on `/login` |
| SSRF in image hash | High if present | Holds. HTTPS only, private DNS blocked, redirects rechecked, body capped, magic bytes required. Live `/api/image-hash?url=https://127.0.0.1/` and metadata IP both return `{"hash":null}`. | `prelaunchWebReview.test.ts` (`image hash fetch refuses private...`); `imageHash.test.ts` | `web/lib/imageHash.ts` |
| Image upload SSRF, path tricks, polyglot, SVG, cost (#198) | High | Not on live (`/api/token-images` is 404). Latest #198 sniffs bytes on the server and stores only after that. Confirm reads this store by path, not an arbitrary URL. Remaining gaps: in-memory IP limits only, no wallet limit, no shared daily cap like `/api/artwork`, 4 MB files with no pixel cap, leftover confirm route. `head()` treats a miss only when the error matches `/not found/i`. `@vercel/blob` 3.0.1 throws `BlobNotFoundError` with message `The requested blob does not exist`, so the first store of a new image can fail when the flag is on. | #198 `tokenImage.test.ts`. Gap recorded here; not retested as a live upload. | `origin/cursor/token-image-upload-b487` `web/lib/tokenImageStore.ts`, `web/app/api/token-images/*` |
| Upload abuse on current artwork route | Medium | Holds while uploads stay off. Live `/api/artwork` returns `{"enabled":false}`. The route checks same-site, IP limits, a shared daily cap, 1 MB, a 40 megapixel cap, and re-encodes with sharp. | `artwork.test.ts`, `apiGuards.test.ts` | `web/app/api/artwork/route.ts`, `web/lib/artwork.ts` |
| Snapshot, analytics, metrics, sparklines spam | Medium | Gap. `/api/search`, `/api/rpc`, comments, reports and image-hash have limits. `/api/snapshot`, `/api/metrics`, `/api/sparklines` and token market reads do not. Snapshot is cached, but a cache miss rebuilds from chain. A later change should add a per-visitor limit. | `prelaunchWebReview.test.ts` (`snapshot, metrics and sparklines currently have no per-visitor limit`) | Route sources. Live snapshot returned 200. |
| Report and comment poison | Medium | Holds with limits. Reports need a launched token, same-site POST, IP limit, global hourly cap, and per-reporter caps. Comments need a wallet signature, nonce, and limits. | `reports.test.ts`, comments tests | `web/app/api/reports/route.ts`, `web/app/api/comments/route.ts` |
| Secrets in the client bundle, source maps, `NEXT_PUBLIC_*` | High if present | Holds. No `NEXT_PUBLIC_*` secret names. Live JS chunks had no blob token, keeper key, or private-key PEM. Source map URLs returned 403. Privy app id is public by design. | `prelaunchWebReview.test.ts` (`cross-site posts...`); `scripts/ci/check-secrets.mjs` | Live chunk scan, 31 Dec 2026 |
| Privy / SIWE session | Medium | Login is Privy's SIWE. #202 adds X Layer switch before sign-in. Latest #202 head `c809112` opens the login chooser before talking to a locked injected wallet. Site transactions still go through the guard, not Privy send hooks. | `walletCalls.test.ts`; #202 login tests | `web/lib/__tests__/walletCalls.test.ts` |
| Impersonator detection bypass | High | Partial. Live token API marks `OkPad` and `OKPad Family` as impersonation and returns no trade row. Token pages title `Unofficial token`. Search returns no rows for `OkPad`. `/api/snapshot` still includes those rows, with `brandWarning`, so aggregates can count them. Explore and Trade filter with `visibleExploreTokens`. The RPC fallback in `LaunchApp` only drops verification tokens before later display filters. A `0c0c` suffix is not treated as official. B4 (every official coin ends in `0C0C`) is not on `main` yet; suffix alone must never mean official. | `prelaunchWebReview.test.ts` (impersonation tests); `impersonationTokens.test.ts`, `impersonationEvasion.test.ts` | Live `/api/snapshot` and `/api/token/0x2ed1E024D5c2C4046D67Cf3cFe5e88dC3D528879` |
| Pasted pair address (#194 candidate) | High if present | Holds on the candidate branch. A pasted address only matches a listed pair. Unknown addresses stay unavailable. Flag defaults off. | candidate `pairAddressSearch.test.ts` | `release/combined-ui-candidate` `web/lib/pairs.ts` |
| Keeper wallet and config | High | Partial. Dry-run is the default. The keeper key comes only from `OKPAD_KEEPER_PRIVATE_KEY`. On `main` the keeper refuses the old deployer address and does not refuse the current owner `0x4483...97af`. #213 adds that refusal. | `prelaunchWebReview.test.ts` (`keeper refuses the deployer key...`) | `keeper/src/tx.ts`, `keeper/src/config.ts` |
| Moderation owner after the ownership move | High | Gap on `main` and, unless a later deploy changed it, on the live site code path. `MODERATION_OWNER` is still `0xf9CA...bA1A`. The new owner cannot hide tokens or set site control until this matches the chain owner. #213 updates it. | `prelaunchWebReview.test.ts` (`moderation owner on main is still the former deployer`) | `web/lib/moderation.ts` |
| Launch-day scripts (#214) | Medium | Holds for key handling. Rehearsal writes only to a local fork and does not read the owner key. The runbook shows `cast send --private-key "$XLAYER_OWNER_PRIVATE_KEY"`, which can land in shell history. Prefer a keystore or hardware wallet on launch day. | #214 `scripts/test/launch-day.test.mjs` | `docs/launch-day.md` on that branch |
| Wallet before the launch form (#199) | Low | No new transaction path. The form stays hidden until a wallet is connected. Connecting does not launch. | #199 `launchConnect.test.ts` | `web/components/launch/LaunchWizard.tsx` on that branch |
| Dependency audit | Medium | Holds. `npm audit --audit-level=high` reported 0 vulnerabilities in web, keeper, sdk, cli, indexer and mcp on 31 Dec 2026. | CI `Dependency Audit (npm)` | Local audit of those six packages |
| Live security headers | Medium | Holds, with one odd cache header. Live pages send HSTS, nosniff, DENY, referrer policy, permissions policy, COOP, and the CSP above. `/api/snapshot` and `/api/metrics` answered `cache-control: public` without the `s-maxage` the source sets. CDN still served a stale snapshot (`age: 15`). | Live `curl -sI` | `https://okpad.family` headers, 31 Dec 2026 |
| `release/launch-candidate` | — | Branch not on the remote at review time. Re-check when B8 opens. | — | `git ls-remote` |

## What already holds

- Every wallet send on the site is supposed to pass `guarded()`. The wallet-call scan fails the build if a file talks to a wallet around that guard.
- Approvals are exact amounts, with a reset to zero first for tokens that reject a non-zero overwrite.
- Fake OKPad coins are hidden from search and trade lists. Their token page does not offer a trade.
- Image-hash downloads cannot target loopback, link-local, or cloud metadata addresses.
- Artwork serving uses `nosniff` and a sandbox CSP.

## Open before launch

1. Merge and deploy #213 so moderation and the keeper follow the current owner.
2. Do not turn on #198 until Blob miss handling, shared upload limits, and pixel limits are fixed.
3. Add per-visitor limits on snapshot, metrics, sparklines and token market reads.
4. When B4 ships, treat `0C0C` as a display hint only. Official status stays the locked `mainToken`.
5. Re-read `release/launch-candidate` when it exists. It will combine #198, #199, #202 and the `0C0C` work.

## Checks run

- `cd web && node --test lib/__tests__/prelaunchWebReview.test.ts`
- `npm audit --audit-level=high` in web, keeper, sdk, cli, indexer, mcp
- Read-only GET of `https://okpad.family`, `/api/snapshot`, `/api/token/...`, `/api/search`, `/api/image-hash`, `/api/artwork`, `/api/moderation`, and selected JS chunks
