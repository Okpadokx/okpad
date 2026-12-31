#!/usr/bin/env node
/**
 * Read-only V1.6 spend check.
 *
 *   node scripts/v16/v16-spend-check.mjs --fixture scripts/test/fixtures/v16-step10-spend.json
 *   node scripts/v16/v16-spend-check.mjs --rpc https://rpc.xlayer.tech --fixture <window.json>
 *
 * With --rpc the window, wallets, budget, inflows and exclusions come from the fixture.
 * Balances, nonces and receipts are re-read from the chain. Nothing is sent.
 */
import fs from "node:fs";
import path from "node:path";
import { accountSpend, collectWindow, loadFixture } from "./spend-accounting.mjs";

const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) continue;
  const k = a.slice(2);
  const next = argv[i + 1];
  if (next === undefined || next.startsWith("--")) opt[k] = true;
  else { opt[k] = next; i++; }
}

if (opt.help || !opt.fixture) {
  console.log("usage: node scripts/v16/v16-spend-check.mjs --fixture <file> [--rpc <url>] [--out <file>]");
  process.exit(opt.help ? 0 : 2);
}

const fixture = loadFixture(path.resolve(String(opt.fixture)));
let input = fixture;
if (opt.rpc) {
  const collected = await collectWindow({
    rpc: String(opt.rpc),
    fromBlock: Number(fixture.fromBlock),
    toBlock: Number(fixture.toBlock),
    wallets: fixture.wallets,
  });
  input = { ...fixture, ...collected };
}

const result = accountSpend(input);
const text = JSON.stringify(result, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
if (opt.out) fs.writeFileSync(path.resolve(String(opt.out)), text + "\n");
console.log(text);
if (result.result !== "PASS") process.exit(1);
