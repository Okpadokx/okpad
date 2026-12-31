import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ownsFeeToken } from "../config.ts";

const creator = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const recipient = "0xC31ed9D127BE6b46a9909aB8a66a4cE5adfA0840";
const stranger = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
const token = { creator, feeRecipient: recipient };

test("ownsFeeToken matches creator and fee recipient, case-insensitively", () => {
  assert.equal(ownsFeeToken(token, creator), true);
  assert.equal(ownsFeeToken(token, creator.toLowerCase()), true);
  assert.equal(ownsFeeToken(token, recipient.toLowerCase()), true);
  assert.equal(ownsFeeToken(token, stranger), false);
  assert.equal(ownsFeeToken(token, null), false);
});

test("Earn tab collect never falls back to every token when the wallet owns none", () => {
  const src = readFileSync(new URL("../../components/earn/EarnView.tsx", import.meta.url), "utf8");
  const earn = src.slice(src.indexOf("export function EarnView("));
  const collect = earn.slice(earn.indexOf("async function collect()"), earn.indexOf("async function claim()"));
  assert.equal(collect.includes("owned.length > 0 ? owned : pool"), false);
  assert.equal(collect.includes("ownsFeeToken(t, account)"), true);
  assert.equal(/const targets = pool;/.test(collect), false);
});

test("snapshot prefetch rejections are handled so a down snapshot API raises no page error", () => {
  const src = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");
  assert.equal(src.includes("window.__okpadLaunchSnapshot.catch(function(){});"), true);
  assert.equal(src.includes("window.__okpadTokenSnapshot.catch(function(){});"), true);
});
