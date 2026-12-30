#!/usr/bin/env node
/**
 * Proves that the contracts on X Layer were built from the source in this repository.
 *
 *   node scripts/ci/verify-bytecode.mjs --out <contracts/out of the deployed commit> --rpc <url>[,<url>]
 *   node scripts/ci/verify-bytecode.mjs --print-source-commit
 *
 * Compares every contract in deployments/xlayer-196.json, byte for byte, with a build of the commit named in
 * .github/signed-off-addresses.json. Two things are allowed to differ and are checked separately:
 *  - immutables (constructor values): every copy of one immutable must hold the same value, and the values are printed;
 *  - the 32-byte source hash solc puts in the metadata, which depends on folder layout and is never executed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isMain, option, repoRoot } from "./lib.mjs";

/** CBOR metadata: {"ipfs": 34 bytes starting 1220, "solc": 0.8.33}. The compiler version stays part of the comparison. */
const METADATA = /a2646970667358221220([0-9a-f]{64})64736f6c6343([0-9a-f]{6})0033/g;
const hex = (s) => s.toLowerCase().replace(/^0x/, "");
export const maskMetadata = (code) => hex(code).replace(METADATA, (_all, _hash, solc) => `a2646970667358221220${"0".repeat(64)}64736f6c6343${solc}0033`);

export function compare(artifact, chainCode) {
  const built = hex(artifact.deployedBytecode.object);
  const live = hex(chainCode);
  if (!/^[0-9a-f]+$/.test(built)) return { ok: false, reason: "the build has unlinked libraries or no code" };
  if (!live) return { ok: false, reason: "no code on chain" };
  if (built.length !== live.length) return { ok: false, reason: `length differs: built ${built.length / 2} bytes, on chain ${live.length / 2}` };
  const a = built.split("");
  const b = live.split("");
  const immutables = [];
  for (const places of Object.values(artifact.deployedBytecode.immutableReferences ?? {})) {
    const values = new Set();
    for (const { start, length } of places) {
      values.add(live.slice(start * 2, (start + length) * 2));
      for (let i = start * 2; i < (start + length) * 2; i++) a[i] = b[i] = "0";
    }
    if (values.size !== 1) return { ok: false, reason: "copies of one immutable hold different values" };
    immutables.push("0x" + [...values][0].replace(/^0{24}(?=[0-9a-f]{40}$)/, ""));
  }
  const x = maskMetadata(a.join(""));
  const y = maskMetadata(b.join(""));
  if (x !== y) {
    let i = 0;
    while (x[i] === y[i]) i++;
    return { ok: false, reason: `code differs at byte ${i >> 1}` };
  }
  return { ok: true, exact: a.join("") === b.join(""), immutables };
}

async function getCode(urls, address) {
  let last = "no RPC given";
  for (const url of urls) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const call = async (method, params) => {
          const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
          const j = await res.json();
          if (typeof j.result !== "string") throw new Error(j.error?.message ?? `HTTP ${res.status}`);
          return j.result;
        };
        if (BigInt(await call("eth_chainId", [])) !== 196n) throw new Error("RPC is not X Layer");
        return await call("eth_getCode", [address, "latest"]);
      } catch (e) {
        last = e.message;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }
  throw new Error(`could not read ${address}: ${last}`);
}

async function main(argv) {
  const record = JSON.parse(fs.readFileSync(path.join(repoRoot, ".github/signed-off-addresses.json"), "utf8"));
  if (!/^[0-9a-f]{40}$/.test(record.sourceCommit)) throw new Error("sourceCommit is not a full commit hash");
  if (argv.includes("--print-source-commit")) return console.log(record.sourceCommit);
  const out = path.resolve(option(argv, "--out") ?? "");
  const urls = (option(argv, "--rpc") ?? "").split(",").filter(Boolean);
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "deployments/xlayer-196.json"), "utf8"));
  const lines = ["## Deployed bytecode against source", "", `Source commit: ${record.sourceCommit}`, "", "| Contract | Address | Result |", "| --- | --- | --- |"];
  let failed = 0;
  for (const [name, address] of Object.entries(manifest.contracts)) {
    const artifact = JSON.parse(fs.readFileSync(path.join(out, `${name}.sol/${name}.json`), "utf8"));
    const code = await getCode(urls, address);
    const r = compare(artifact, code);
    if (!r.ok) failed++;
    const sha = crypto.createHash("sha256").update(Buffer.from(hex(code), "hex")).digest("hex").slice(0, 16);
    lines.push(`| ${name} | ${address} | ${r.ok ? (r.exact ? "exact match" : "same code, different source-hash in the metadata") : "MISMATCH: " + r.reason} |`);
    console.log(`${r.ok ? "ok  " : "FAIL"} ${name} ${address} sha256 ${sha} ${r.ok ? "immutables: " + (r.immutables.join(" ") || "none") : r.reason}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  if (failed) throw new Error(`${failed} contract(s) on X Layer do not match the source`);
  console.log("Every deployed contract matches the source");
}

if (isMain(import.meta)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error("verify-bytecode: " + e.message);
    process.exit(1);
  });
}
