#!/usr/bin/env node
/**
 * Reads the code of every contract the website may send people to and pins its hash in
 * web/lib/codeHashes.ts. From then on the site refuses a contract whose code is different.
 *
 * Reads only. Never signs or sends anything. Needs web/node_modules (cd web && npm ci).
 *
 *   node scripts/pin-code-hashes.mjs --rpc https://rpc.xlayer.tech --rpc https://xlayerrpc.okx.com          print
 *   node scripts/pin-code-hashes.mjs --rpc https://rpc.xlayer.tech --rpc https://xlayerrpc.okx.com --write  print and save
 *
 * --write needs two different RPC hosts that agree, so one bad node can't pin the wrong code. Run it again after
 * every contract change (after scripts/v16-migrate/migrate-v16.mjs), and compare the result with the
 * runtime code hashes on Sourcify or in security-evidence before committing.
 */
import { createRequire, register } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = new URL("../web/", import.meta.url);
const { keccak256 } = createRequire(new URL("package.json", web))("viem");
register("./scripts/ts-ext-loader.mjs", web);
const { pinnedContracts } = await import(new URL("lib/txGuard.ts", web).href);

const argv = process.argv.slice(2);
const rpcs = argv.flatMap((arg, i) => (arg === "--rpc" && argv[i + 1] ? [argv[i + 1]] : []));
const write = argv.includes("--write");
const stop = (message) => {
  console.error("pin-code-hashes: " + message);
  process.exit(1);
};
if (rpcs.length === 0) stop("give at least one --rpc <url>");
if (write && new Set(rpcs.map((url) => new URL(url).host)).size < 2) stop("--write needs two --rpc urls on different hosts, so that they can be compared");

async function ask(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${new URL(url).host}: ${body.error.message}`);
  return body.result;
}

try {
  for (const url of rpcs) {
    if (Number(await ask(url, "eth_chainId", [])) !== 196) stop(`${new URL(url).host} is not X Layer (chain 196)`);
  }
  const pins = new Map();
  for (const { name, address } of pinnedContracts()) {
    const hashes = [];
    for (const url of rpcs) {
      const code = await ask(url, "eth_getCode", [address, "latest"]);
      if (typeof code !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(code)) stop(`no code at ${name} (${address}) on ${new URL(url).host}`);
      hashes.push(keccak256(code));
    }
    if (new Set(hashes).size !== 1) stop(`the nodes disagree about ${name} (${address})`);
    pins.set(address.toLowerCase(), { name, hash: hashes[0] });
    console.log(`${hashes[0]}  ${address}  ${name}`);
  }
  if (write) {
    const file = fileURLToPath(new URL("lib/codeHashes.ts", web));
    const rows = [...pins].map(([address, { name, hash }]) => `  // ${name}\n  "${address}": "${hash}",\n`).join("");
    const before = readFileSync(file, "utf8");
    const start = before.indexOf("> = {\n");
    if (start < 0) stop("web/lib/codeHashes.ts does not look as expected");
    writeFileSync(file, before.slice(0, start) + "> = {\n" + rows + "};\n");
    console.log(`Saved ${pins.size} hashes to web/lib/codeHashes.ts. The check is now on.`);
  }
} catch (error) {
  stop(error instanceof Error ? error.message : String(error));
}
