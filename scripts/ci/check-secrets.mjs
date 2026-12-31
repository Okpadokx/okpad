#!/usr/bin/env node
/**
 * Fails when a tracked file holds a private key or an access token. GitHub's own scanning knows the tokens of many
 * services but not a raw wallet key, which is the most expensive thing to leak here. Prints the place, never the value.
 */
import crypto from "node:crypto";
import path from "node:path";
import { isMain, option, repoRoot, safe, workingTree } from "./lib.mjs";

/** sha256 of anvil's ten public test keys. */
const TEST_KEYS = new Set([
  "bc1a50966c9e6486bc4ebf880b51611a2a97fcb8e7a6976e9b81a9e3e8ca0e3c",
  "8335c55334821eefd4334369ff9c04a8594f161013cf9d87f58802d87297837e",
  "b26ab6529d20ebebb4192256f202984754f785481c64b1a1aed58cac93b3617e",
  "64034b44c579b335ab5e85debbfe72789e970138cc8d296799c3833a2a8525fb",
  "4d3e46eec8244d1d106f866ee48994f6176705298aee1b8426b2ad2529eb454b",
  "0aedba9d586f34f95cf1f0d54926f62e8a078ce2ca593be73ab27a87d3ff9c5d",
  "28e543d3753fc9d14c658ebef20b76a3b5f8e7d78667baf27832ceb3bea01bdf",
  "f070994a8599478580678f2b9482c5f02bb3de0647281e8efae183669425808a",
  "38e69fdd19aefeb4adf56312f10e62c30274997835173c7006308323ad7db506",
  "967f21586cdf1248a862f2cfb330099701c942c2c7a7537c54f7ec48f8556505",
]);
const WALLET_KEY = /(?:private[_-]?key|secret[_-]?key|\bpk\b|--private-key|deployer[_-]?key|keeper[_-]?key)[^\n]{0,60}?(?<![0-9a-f])(?:0x)?([0-9a-f]{64})(?![0-9a-f])/gi;
const TOKENS = {
  "private key file": /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  "GitHub token": /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g,
  "npm token": /\bnpm_[A-Za-z0-9]{36}\b/g,
  "AWS key": /\bAKIA[0-9A-Z]{16}\b/g,
  "Slack or Discord webhook": /hooks\.slack\.com\/services\/T\w+\/\w+\/\w+|discord(?:app)?\.com\/api\/webhooks\/\d{10,}\/[\w-]{40,}/g,
  "Telegram bot token": /\b\d{8,10}:AA[\w-]{33}\b/g,
  "AI service key": /\b(?:sk-(?:proj-|ant-)[\w-]{24,}|xai-[A-Za-z0-9]{40,})/g,
  "Vercel Blob token": /\bvercel_blob_rw_[A-Za-z0-9]{12,}_[A-Za-z0-9]{20,}/g,
};

export function findSecrets(text) {
  const found = [];
  const at = (i) => text.slice(0, i).split("\n").length;
  for (const m of text.matchAll(WALLET_KEY)) {
    const key = m[1].toLowerCase();
    if (/^(.{1,8})\1+$/.test(key) || /^0{40}/.test(key)) continue;
    if (!TEST_KEYS.has(crypto.createHash("sha256").update(key).digest("hex"))) found.push({ type: "wallet private key", line: at(m.index) });
  }
  for (const [type, re] of Object.entries(TOKENS)) for (const m of text.matchAll(re)) found.push({ type, line: at(m.index) });
  return found;
}

if (isMain(import.meta)) {
  const tree = workingTree(path.resolve(option(process.argv, "--repo") ?? repoRoot));
  const bad = tree.list().flatMap((f) => (/\.(png|jpe?g|gif|webp|ico|woff2?|pdf|mp4)$/i.test(f) ? [] : findSecrets(tree.read(f)).map((s) => `${safe(f)}:${s.line}: ${s.type}`)));
  if (bad.length) {
    console.error(`Possible secret in the repository. If it is real, replace it at once: removing the commit is not enough.\n- ${bad.join("\n- ")}`);
    process.exit(1);
  }
  console.log("Secret check passed");
}
