# Locking down GitHub, Vercel, the domain and X

This is a list of clicks for the owner. Do it from the top: the first four steps close the ways to take money or replace the site.

Why it matters: a merge to `main` puts the website live, and a GitHub Actions job holds the key of the keeper wallet. Anyone who can merge, edit a workflow or change a setting can reach both.

Menu names can change slightly. If one is missing, search the settings page for the words in **bold**.

## 1. Lock your own account with a passkey or hardware key

The repository belongs to a personal account, so that account is the master key.

1. Open [github.com/settings/security](https://github.com/settings/security).
2. Under **Passkeys**, choose **Add a passkey**. A hardware key such as a YubiKey is best. Add a second one and keep it somewhere else.
3. Under **Two-factor authentication**, turn it on. Remove **SMS/Text message** if it is listed: phone numbers can be stolen.
4. Download the **recovery codes** and keep them offline, not in email or cloud notes.
5. Under **Sessions**, sign out every device you do not know.
6. Do the same for the email account behind GitHub. Whoever reads that mailbox can reset the rest.

## 2. Give the AI agents their own accounts

An agent that works through your account is you, as far as GitHub knows: nobody can tell its actions from yours, and it can change the settings on this page. No rule below helps unless every agent has its own account.

1. Create one new GitHub account for the agents, for example `okpad-agent`, with its own email and passkey. GitHub's terms allow one free machine account per person. For two agents, make the second one a GitHub App, or let both use this account and tell them apart by branch name.
2. In the repository, open **Settings > Collaborators > Add people** and add that account. A collaborator can push branches and open pull requests, but cannot change settings.
3. Reconnect each agent using the agent account.
4. In your own account, open [github.com/settings/installations](https://github.com/settings/installations) and [github.com/settings/applications](https://github.com/settings/applications). Remove the agents' access from both the **Installed GitHub Apps** and **Authorized** tabs. Keep Vercel.
5. Open [github.com/settings/tokens](https://github.com/settings/tokens). Delete every token, classic and fine-grained, that you do not recognise or that an agent used. Check [github.com/settings/keys](https://github.com/settings/keys) for SSH keys too.
6. Give the agents their own logins at Vercel and X as well, or none.

From then on, an approval by your account is an approval by you. Never connect an agent to it again.

## 3. Protect main

Do step 2 first. A merge to `main` is what puts the website live. The gate is automatic: tests, the web build, and an independent review of the current commit. Do not put a manual approval back in this rule unless you want every merge to wait for you.

Open the repository, then **Settings > Branches** and edit the rule for `main`.

1. Tick **Require a pull request before merging**.
2. Leave **Require approvals** off. The required check **Independent review** is the review step. GitHub Actions runs the verification checks and posts one evidence review as `github-actions[bot]`. No extra secret is required.
3. Tick **Require status checks to pass** and **Require branches to be up to date**. Keep **Contracts (Foundry)**, **SDK (@okpad/sdk)**, **Web (Next.js)** and **Manifest & ABI Integrity**. Add **Keeper (@okpad/keeper)**, **Address sign-off** and **Independent review**. A new check can be picked after it has run once.
4. Do not add the check that starts with **OWNER, READ BEFORE MERGING**. It turns red on purpose, to make you look.
5. Tick **Do not allow bypassing the above settings**. Without it, an administrator can merge past every rule. The current rule is enforced for non-administrators only.
6. Leave **Allow force pushes** and **Allow deletions** off.
7. Add a second rule for `develop` with the same ticks. First merge `main` into `develop`, so it has the same checks.

Until those boxes are ticked, write down that they are still off. This repository's automation cannot change branch protection.

Before you approve, read the red **OWNER, READ BEFORE MERGING** check. Open it and read the list. If an address changed, open the new address on the explorer and compare every character with what you expect.

## 4. Protect the keeper key

1. Open **Settings > Environments > keeper**. Create it if it is not there.
2. Under **Deployment branches and tags**, choose **Selected branches and tags** and add `main` only.
3. Make a new wallet for the bot and send it a few days of gas. Do not reuse a key that was stored anywhere else before.
4. Under **Environment secrets**, add `OKPAD_KEEPER_PRIVATE_KEY` with the new wallet's key, and `KEEPER_ALERT_WEBHOOK_URL` and `KEEPER_HEARTBEAT_URL` if you use them. An environment secret is used instead of a repository secret with the same name.
5. Do not set **Required reviewers**: the job runs every 15 minutes and would wait for you each time.
6. When the new workflow is on `main` and one run has succeeded with the new wallet, open **Settings > Secrets and variables > Actions**. Under **Repository secrets**, delete the same three names. The environment only protects a key that is stored nowhere else.
7. Send the remaining OKB from the old wallet to the new one and stop using the old one. GitHub never shows a saved key again, so you need your own copy of the old key for this.
8. The keeper wallet needs no other funds and must not be the owner or deployer wallet. Under **Settings > Secrets and variables > Actions > Variables**, look at `KEEPER_MAX_BALANCE_WEI`. The bot refuses to run when the wallet holds more than this, so it should be a small amount such as `500000000000000000` (0.5 OKB).

## 5. Limit what workflows may do

Open **Settings > Actions > General**. Do part 2 only when the workflows with pinned actions are on `main`: before that it would stop the metrics job.

1. Under **Actions permissions**, choose **Allow Okpadokx, and select non-Okpadokx, actions**. Tick **Allow actions created by GitHub** and add `foundry-rs/foundry-toolchain@*`.
2. Tick **Require actions to be pinned to a full-length commit SHA**.
3. Under **Approval for running fork pull request workflows**, choose **Require approval for all external contributors**.
4. Under **Workflow permissions**, choose **Read repository contents and packages permissions**. The Production gate workflow asks for `pull-requests: write` so it can post one evidence review. If **Independent review** fails and says to change Workflow permissions, choose **Read and write permissions**. No extra secret is required.
5. Untick **Allow GitHub Actions to create and approve pull requests**.
6. In the **Actions** tab, open **V1.6 fork suites (throwaway)**, then the three dots, then **Disable workflow**. Delete the branch `ci/v1.6-fork-run` and other branches that are finished.

## 6. Turn on the scanners

Open **Settings > Advanced Security** (or **Code security**).

1. Turn on **Dependabot alerts** and **Dependabot security updates**.
2. Keep **Secret scanning**, **Push protection** and **Private vulnerability reporting** on.
3. Turn on **CodeQL analysis** with the default setup.
4. Close the older Dependabot pull requests that point at `main`. New version updates go to `develop`. Security fixes still go to `main`, and the owner check is red on them because they change dependencies: that is expected.

## 7. Vercel

A Vercel login can replace the website without touching GitHub.

1. In **Account Settings > Authentication**, add a passkey and turn on two-factor authentication. Sign in with your own account, not one an agent uses.
2. In the team's **Settings > Members**, remove everyone who does not need access. In **Account Settings > Tokens**, delete tokens you do not know.
3. In the project's **Settings > Git**, check that the **Production Branch** is `main` and keep **Git Fork Protection** on. Preview deployments for pull requests can stay on.
4. Leave production deploys coming from `main` only. After branch protection is on, a merge to `main` already means the required checks passed. Do not add a second manual promote step unless a deploy is going wrong.
5. In **Settings > Deployment Protection**, protect preview deployments with **Vercel Authentication**.
6. In **Settings > Environment Variables**, mark secrets as **Sensitive** and limit them to **Production**, so a preview build of a pull request cannot read them.
7. In **Settings > Build and Deployment**, set the **Install Command** to `npm ci --ignore-scripts`.
8. Learn **Instant Rollback** now: **Deployments**, pick the last good one, three dots, **Instant Rollback**. It is the fastest way to remove a bad version.

## 8. The domain

Whoever controls `okpad.family` controls what visitors see.

1. At the registrar, add a passkey or an authenticator app. Remove SMS.
2. Turn on **Registrar lock**, also called **Transfer lock**. Ask support whether they offer **registry lock**, which needs a phone call for every change.
3. Turn on **DNSSEC**. If DNS is hosted somewhere else than the registrar, copy the DS record from the DNS host to the registrar. A wrong DS record takes the site offline, so check with [dnsviz.net](https://dnsviz.net) right after.
4. Turn on **auto-renew** with a card that will not expire soon, and WHOIS privacy.
5. Add a **CAA** record that allows only the certificate authorities Vercel names in its documentation.
6. Delete DNS records for services you no longer use.

## 9. The X account

Fake launch posts from a stolen account are one of the most common ways holders lose money.

1. In **Settings > Security and account access > Security > Two-factor authentication**, choose **Security key** or **Authentication app**. Turn off **Text message**.
2. Turn on **Password reset protect**.
3. In **Apps and sessions > Connected apps**, remove every app you do not use now. In **Sessions**, log out the others.
4. Use **Delegate** for helpers. Never share the password.
5. Put the contract address in the bio and the pinned post, and say that you never send links by direct message.

## 10. If something looks wrong

1. Website: roll back in Vercel (step 7, part 8), then turn off automatic production deployments.
2. Keeper: open **Actions > Dividend Keeper**, three dots, **Disable workflow**. Move the OKB out of the wallet and create a new key.
3. Keeper stops at "Restore durable state": see [If the saved state is broken](../run-the-bot.md#if-the-saved-state-is-broken).
4. GitHub: change the password, sign out all sessions, remove all tokens and apps, then read [github.com/settings/security-log](https://github.com/settings/security-log).
5. Tell users on every channel you still control what not to click.

## What the repository checks by itself

| Check | What it stops |
| --- | --- |
| **Independent review** | A pull request to `main` whose current commit has no evidence review from the Actions reviewer. |
| **Address sign-off** | An address in the site, SDK, keeper or deployment files that is not in [`.github/signed-off-addresses.json`](../../.github/signed-off-addresses.json). It runs from `main`, so a pull request cannot switch it off. |
| **OWNER, READ BEFORE MERGING** | Nothing. It tells you that addresses, security headers, workflows, dependencies or transaction code change. |
| **Manifest & ABI Integrity** | The same address check on the branch, new install scripts, packages from outside npm, lockfile changes that do not match, workflows with new rights, and committed keys. |
| **Deployed Bytecode Matches Source** | A live contract that was not built from the commit in the signed-off record. |

These checks stop mistakes and make an attack visible. They do not replace steps 1 to 4: someone who holds the owner's account can turn them off, and an address split into pieces or hidden in a picture is not found.

## Signing off an address

When **Address sign-off** or **Manifest & ABI Integrity** says that addresses do not match, look at every address it names on the explorer. This also happens for harmless changes, such as hiding a test token. If all are right, someone runs `node scripts/ci/address-guard.mjs --write` and commits `.github/signed-off-addresses.json` in the same pull request.

After a new deployment, add the commit the contracts were built from: `node scripts/ci/address-guard.mjs --write --source-commit <full commit>`. [Go live with V1.6](../go-live-v1-6.md) has this in steps 8 and 11.
