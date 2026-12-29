import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FEE_GAS_BUFFER_BPS, withGasBuffer } from "../gasBuffer.ts";

test("fee gas buffer adds 30 percent, rounding up", () => {
  assert.equal(FEE_GAS_BUFFER_BPS, 3000n);
  assert.equal(withGasBuffer(455_279n), 591_863n);
  assert.equal(withGasBuffer(1n), 2n);
  assert.ok(withGasBuffer(455_043n) > 455_279n);
});

test("collect and claim writes send the buffered gas limit", () => {
  for (const file of ["../../components/LaunchApp.tsx", "../../components/ProfileView.tsx"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    const writes = src.split("writeContract({").slice(1);
    const feeWrites = writes.filter((w) => /collectFeesForToken|claimCreatorFees/.test(w.slice(0, 260)));
    assert.equal(feeWrites.length, 3, file);
    for (const w of feeWrites) assert.match(w.slice(0, 320), /\n\s+gas,\n/, file);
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
    "../../components/ProfileView.tsx",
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
