import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FEE_GAS_BUFFER_BPS,
  LAUNCH_GAS_CAP,
  LAUNCH_GAS_TOO_HIGH_MESSAGE,
  launchContractGas,
  launchGasLimit,
  withGasBuffer,
} from "../gasBuffer.ts";
import { plainActionError } from "../formErrors.ts";

test("fee gas buffer adds 30 percent, rounding up", () => {
  assert.equal(FEE_GAS_BUFFER_BPS, 3000n);
  assert.equal(withGasBuffer(455_279n), 591_863n);
  assert.equal(withGasBuffer(1n), 2n);
  assert.ok(withGasBuffer(455_043n) > 455_279n);
});

test("collect and claim writes send the buffered gas limit", () => {
  // EarnView and ProfileView both collect and claim through lib/creatorClaims.ts.
  const src = readFileSync(new URL("../creatorClaims.ts", import.meta.url), "utf8");
  const writes = src.split("writeContract({").slice(1);
  assert.equal(writes.length, 2);
  for (const w of writes) assert.match(w.slice(0, 320), /\n\s+gas,\n/);
  for (const file of ["../../components/earn/EarnView.tsx", "../../components/ProfileView.tsx"]) {
    const view = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(view, /collectPoolFees\(/, file);
    assert.match(view, /claimCreatorBalances\(/, file);
    assert.doesNotMatch(view, /functionName: "(collectFeesForToken|claimCreatorFees\w*)"/, file);
  }
});

test("a refused network switch is reported as a network problem, not a rejected transaction", () => {
  const src = readFileSync(new URL("../wallet.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export async function ensureSelectedChain"), src.indexOf("export function walletErrorMessage"));
  assert.match(fn, /code === 4001/);
  assert.match(fn, /before signing/);
});

test("connect wallet modal renders through a portal on document.body", () => {
  const src = readFileSync(new URL("../../components/WalletControls.tsx", import.meta.url), "utf8");
  assert.match(src, /createPortal\(/);
  assert.match(src, /document\.body/);
});

test("all user writeContract calls pass a buffered gas limit", () => {
  const files = [
    "../trade.ts",
    "../../components/LaunchApp.tsx",
    "../creatorClaims.ts",
    "../earningsReads.ts",
    "../../components/ReferralsPanel.tsx",
    "../../components/HolderDividendsPanel.tsx",
  ];
  for (const file of files) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    const writes = src.split("writeContract({").slice(1);
    assert.ok(writes.length > 0, file);
    for (const w of writes) {
      assert.match(w.slice(0, 380), /\n\s+gas(?:[:,\s])/, file);
    }
  }
});

test("launch gas is buffered, capped at 16.7M and never below the estimate", () => {
  assert.equal(LAUNCH_GAS_CAP, 16_700_000n);
  assert.equal(launchGasLimit(5_000_000n), withGasBuffer(5_000_000n));
  assert.equal(launchGasLimit(13_000_000n), 16_700_000n);
  assert.equal(launchGasLimit(16_700_000n), 16_700_000n);
  for (let estimate = 1_000_000n; estimate <= LAUNCH_GAS_CAP; estimate += 700_001n) {
    const limit = launchGasLimit(estimate);
    assert.ok(limit >= estimate && limit <= LAUNCH_GAS_CAP, String(estimate));
  }
  assert.throws(() => launchGasLimit(16_700_001n), /more gas than X Layer allows/);
});

test("a launch that can't fit is refused, other estimate failures fall back to the wallet", async () => {
  const client = (run: () => Promise<bigint>) => ({ estimateContractGas: run }) as never;
  const request = {} as never;
  assert.equal(await launchContractGas(client(async () => 14_000_000n), request), 16_700_000n);
  await assert.rejects(launchContractGas(client(async () => 17_000_000n), request), /more gas/);
  await assert.rejects(
    launchContractGas(client(async () => { throw new Error("failed", { cause: { details: "gas required exceeds allowance (16777216)" } }); }), request),
    /more gas/,
  );
  // A small allowance is about the wallet's balance, not the network limit.
  assert.equal(await launchContractGas(client(async () => { throw new Error("gas required exceeds allowance (90000)"); }), request), undefined);
  assert.equal(await launchContractGas(client(async () => { throw new Error("timeout"); }), request), undefined);
});

test("the gas message reaches the person launching unchanged", () => {
  assert.equal(plainActionError(new Error(LAUNCH_GAS_TOO_HIGH_MESSAGE), "fallback"), LAUNCH_GAS_TOO_HIGH_MESSAGE);
});

test("the launch transaction uses the capped limit", () => {
  const src = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  const launch = src.slice(src.indexOf("const launchArgs = ["), src.indexOf("launchSentHash = hash;"));
  assert.match(launch, /launchContractGas\(client/);
  assert.doesNotMatch(launch, /bufferedContractGas\(/);
});
