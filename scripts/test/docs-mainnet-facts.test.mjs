import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO = path.resolve(import.meta.dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(REPO, rel), "utf8");

test("current docs name V1.6 as the live deployment", () => {
  const agents = read("AGENTS.md");
  assert.match(agents, /New launches on the live site use V1\.6/);
  assert.doesNotMatch(agents, /live site still points at V1\.5/);

  const security = read("SECURITY.md");
  assert.match(security, /Live V1\.6 deployment \(`main`\)/);
  assert.doesNotMatch(security, /Live V1\.6 deployment \(`main` \/ `develop`\)/);

  const audit = read("docs/SECURITY_AUDIT_REPORT.md");
  assert.match(audit, /now runs \*\*V1\.6\*\*/);
  assert.match(audit, /0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe/);
  assert.doesNotMatch(audit, /now runs \*\*V1\.5\*\*/);
  assert.match(audit, /For V1\.6 holder rewards, see \[Holder Dividends\]\(\.\/dividends\.md\)/);
  assert.doesNotMatch(audit, /For V1\.5 automatic holder dividends/);
  assert.match(audit, /OKPad V1\.6 is live on X Layer Mainnet/);
  assert.doesNotMatch(audit, /OKPad V1\.5 is live/);
  assert.match(audit, /Live V1\.6 bytecode sizes are listed in \[Contracts\]\(\.\/contracts\.md\)/);
  assert.doesNotMatch(audit, /Live V1\.5 bytecode sizes/);

  const goLive = read("docs/go-live-v1-6.md");
  assert.match(goLive, /previousV1_5\.contracts\.DirectLaunchFactory/);
  assert.doesNotMatch(
    goLive,
    /Before the switch \(or after the revert\), the V1\.5 factory is `\.contracts\.DirectLaunchFactory`/,
  );
});

test("site config and docs use the live V1.6 addresses, treasury, chain and RPCs", () => {
  const config = read("web/lib/config.ts");
  const chains = read("web/lib/chains.ts");
  const sdk = read("sdk/src/addresses.ts");
  const manifest = JSON.parse(read("deployments/xlayer-196.json"));

  assert.equal(manifest.chainId, 196);
  assert.equal(manifest.contracts.FeeRouter, "0x8F8C14014d215aD892454F93cfbb925073b1B8cF");
  assert.equal(manifest.platformTreasury, "0x3679a78B588e75877017875Da74ea62ea966239A");

  assert.match(config, /feeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF"/);
  assert.match(config, /platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A"/);
  assert.match(config, /CREATOR_BPS = 7000/);
  assert.match(config, /TREASURY_BPS = 1000/);
  assert.match(config, /BUYBACK_BPS = 2000/);
  assert.match(config, /LAUNCH_FEE_OKB = "0.01"/);
  assert.match(config, /POOL_FEE = 10_000/);

  assert.match(chains, /id: 196/);
  assert.match(chains, /rpcUrl: "https:\/\/rpc\.xlayer\.tech"/);
  assert.match(chains, /fallbackRpcUrl: "https:\/\/xlayerrpc\.okx\.com"/);

  assert.match(sdk, /FeeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF"/);
  assert.match(sdk, /XLAYER_MAINNET_CHAIN_ID = 196/);
  assert.match(sdk, /https:\/\/rpc\.xlayer\.tech/);
  assert.match(sdk, /https:\/\/xlayerrpc\.okx\.com/);
});
