#!/usr/bin/env node
/**
 * LAUNCHPAD_TOKEN_CREATION_CODE: the LaunchpadToken creation bytecode the site and SDK use to predict and mine
 * custom token addresses. It must equal, byte for byte, the bytecode embedded in the deployed LaunchpadTokenDeployer.
 * Even a comment change or a different set of checked-out libraries changes its metadata tail, and with it every
 * predicted address, so a fresh build is never trusted on its own.
 *
 *   --check                        offline: web and SDK agree, and match launchpadTokenCreationCodeSha256 in
 *                                  deployments/xlayer-196.json (the deployed suite)
 *   --check --rpc <url>[,<url>]    also read LaunchpadTokenDeployer on X Layer and require the code to be in it
 *   --write --deployment <json>    take the code recorded (and verified on-chain) by scripts/v16/deploy-v16.mjs
 *   --write --rpc <url>            take the code from contracts/out, but only if the manifest's deployer contains it
 *
 * scripts/v16-migrate/migrate-v16.mjs does the --write step as part of the switch.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CREATION_CODE_FILES = ["web/lib/config.ts", "sdk/src/vanity.ts"];
export const ARTIFACT = "contracts/out/LaunchpadToken.sol/LaunchpadToken.json";
const MANIFEST = "deployments/xlayer-196.json";
const CONSTANT = /(export const LAUNCHPAD_TOKEN_CREATION_CODE\b[^=]*=\s*")(0x[0-9a-fA-F]*)(")/;

function assertCode(code, where) {
  if (typeof code !== "string" || !/^0x(?:[0-9a-f]{2}){100,}$/i.test(code)) {
    throw new Error(`${where}: no usable creation bytecode (missing, empty or with unlinked libraries)`);
  }
  return code.toLowerCase();
}
export function readConstant(txt, where = "source") {
  const m = CONSTANT.exec(txt);
  if (!m) throw new Error(`${where}: LAUNCHPAD_TOKEN_CREATION_CODE not found`);
  return assertCode(m[2], where);
}
export function replaceConstant(txt, code, where = "source") {
  readConstant(txt, where);
  const next = assertCode(code, "new code");
  return txt.replace(CONSTANT, (_all, before, _old, after) => before + next + after);
}
export function codeFromArtifact(file) {
  return assertCode(JSON.parse(fs.readFileSync(file, "utf8")).bytecode?.object, file);
}
export function codeSha256(code) {
  return crypto.createHash("sha256").update(Buffer.from(assertCode(code, "code").slice(2), "hex")).digest("hex");
}
/** True when the deployed contract's runtime bytecode embeds the whole creation code. */
export function deployedCodeContains(runtime, code) {
  return typeof runtime === "string" && runtime.toLowerCase().includes(assertCode(code, "code").slice(2));
}

async function getCode(urls, address) {
  let last;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [address, "latest"] }),
        signal: AbortSignal.timeout(20_000),
      });
      const j = await res.json();
      if (typeof j.result === "string" && j.result.length > 2) return j.result;
      last = j.error?.message || "no code at " + address;
    } catch (e) {
      last = e.message;
    }
  }
  throw new Error("could not read LaunchpadTokenDeployer: " + last);
}

async function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const repo = path.resolve(opt("--repo") ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const abs = (rel) => path.join(repo, rel);
  const manifest = JSON.parse(fs.readFileSync(abs(MANIFEST), "utf8"));
  const deployer = manifest.contracts.LaunchpadTokenDeployer;
  const urls = (opt("--rpc") ?? "").split(",").filter(Boolean);

  if (argv.includes("--write")) {
    let code;
    if (opt("--deployment")) {
      const dep = JSON.parse(fs.readFileSync(opt("--deployment"), "utf8"));
      if (dep.contracts?.LaunchpadTokenDeployer?.toLowerCase() !== deployer.toLowerCase()) {
        throw new Error("that deployment is not the suite in " + MANIFEST + "; migrate the manifest first");
      }
      code = assertCode(dep.launchpadTokenCreationCode, opt("--deployment"));
    } else if (urls.length) {
      code = codeFromArtifact(abs(ARTIFACT));
      if (!deployedCodeContains(await getCode(urls, deployer), code)) {
        throw new Error(`the build in ${ARTIFACT} is not what LaunchpadTokenDeployer ${deployer} deploys; nothing was changed. Build the deployed commit with the same library checkout.`);
      }
    } else throw new Error("--write needs --deployment <json> or --rpc <url>, so the code can be tied to the deployed suite");
    for (const rel of CREATION_CODE_FILES) fs.writeFileSync(abs(rel), replaceConstant(fs.readFileSync(abs(rel), "utf8"), code, rel));
    manifest.launchpadTokenCreationCodeSha256 = codeSha256(code);
    fs.writeFileSync(abs(MANIFEST), JSON.stringify(manifest, null, 2) + "\n");
    console.log("wrote creation code " + codeSha256(code) + " to " + CREATION_CODE_FILES.join(", "));
    return;
  }
  if (!argv.includes("--check")) throw new Error("use --check or --write (see the top of this file)");

  const pinned = manifest.launchpadTokenCreationCodeSha256;
  if (!pinned) throw new Error(MANIFEST + " has no launchpadTokenCreationCodeSha256");
  let code;
  for (const rel of CREATION_CODE_FILES) {
    code = readConstant(fs.readFileSync(abs(rel), "utf8"), rel);
    if (codeSha256(code) !== pinned) throw new Error(`${rel}: creation code ${codeSha256(code)} does not match the deployed suite (${pinned})`);
  }
  if (urls.length && !deployedCodeContains(await getCode(urls, deployer), code)) {
    throw new Error(`LaunchpadTokenDeployer ${deployer} does not contain this creation code: predicted custom addresses would be wrong`);
  }
  console.log(`LaunchpadToken creation code matches V${manifest.version}${urls.length ? " and the deployed LaunchpadTokenDeployer" : ""} (${pinned})`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error("token-creation-code: " + e.message);
    process.exit(1);
  });
}
