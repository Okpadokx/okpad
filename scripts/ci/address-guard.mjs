#!/usr/bin/env node
/**
 * Address guard: no contract, treasury or quote address in the shipped code may change unless the signed-off record
 * (.github/signed-off-addresses.json) changes with it.
 *
 *   --check [--ref <commit>]                 the record matches the code (working copy by default)
 *   --write [--source-commit <commit>]       rewrite the record from the code, after checking the change yourself.
 *                                            After a deployment, name the commit the contracts were built from.
 *   --review --base <commit> --head <commit> for pull requests: check the merge result and say what needs the
 *                                            owner's eyes. Reads both commits as data and runs nothing from them.
 *
 * The record holds every address in every covered file, in order, as one hash per file. Swapping two known addresses
 * or moving one to another variable therefore also counts as a change.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { git, isMain, option, repoRoot, safe, treeAtRef, workingTree } from "./lib.mjs";

export const RECORD = ".github/signed-off-addresses.json";
const MANIFEST = "deployments/xlayer-196.json";

const COVERED = /^(web|sdk|keeper|deployments|mcp|cli|indexer|examples|tokenlists|contracts\/script|scripts\/v16|scripts\/v16-migrate)\//;
const NOT_SHIPPED = /(^|\/)(test|tests|__tests__|node_modules|dist)\/|\.md$|package-lock\.json$|\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|pdf|mp4|wasm)$/i;
/** With or without 0x, so dropping the prefix does not hide an address. */
const ADDRESS = /(?<![0-9a-fA-F])[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;

const RULES = {
  headers: /^(web\/next\.config\.[cm]?[jt]s|web\/(src\/)?(middleware|proxy)\.[jt]s|(web\/)?vercel\.(json|ts))$/,
  workflows: /^(\.github\/|scripts\/ci\/|keeper\/scripts\/)/,
  dependencies: /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|\.npmrc|\.yarnrc\.yml|Dockerfile)$|^\.gitmodules$|^contracts\/(lib\/|foundry\.toml$|remappings\.txt$)/,
  transactions: /^(contracts\/(src|script)\/|keeper\/src\/|sdk\/src\/|scripts\/v16|web\/lib\/(abi|buyback|chains|config|dividends|earnings|gasBuffer|launchForm|launchReceipt|preflight|privy|quotes|referrals|rpc|rpcGuard|suites|trade\w*|vanity|wallet\w*)\.ts$)/,
};
const SENDS_TRANSACTIONS = /writeContract|sendTransaction|sendRawTransaction|signTypedData|signMessage|signTransaction|encodeFunctionData|privateKeyToAccount|eth_send|personal_sign|\bapprove\b|\bpermit\b/;
const LABELS = {
  addresses: "contract or wallet addresses",
  headers: "browser security headers",
  workflows: "workflows or CI guards",
  dependencies: "dependencies",
  transactions: "transaction code",
};

export const isCovered = (file) => COVERED.test(file) && !NOT_SHIPPED.test(file);
export const addressesIn = (text) => (text.match(ADDRESS) ?? []).map((a) => "0x" + a.toLowerCase());
const hashList = (list) => crypto.createHash("sha256").update(list.join("\n")).digest("hex");

export function filesOf(tree) {
  const files = {};
  for (const file of tree.list()) {
    if (!isCovered(file)) continue;
    const list = addressesIn(tree.read(file));
    if (list.length) files[file] = { addresses: list.length, sha256: hashList(list) };
  }
  return files;
}

export function rolesOf(manifest) {
  return {
    deployer: manifest.deployer,
    owner: manifest.owner,
    platformTreasury: manifest.platformTreasury,
    buybackExecutor: manifest.buybackExecutor,
    mainToken: manifest.mainToken,
    ...manifest.contracts,
  };
}

/** Problems in the tree, as sentences. Empty when everything is signed off. */
export function check(tree) {
  if (!tree.has(RECORD)) return [`${RECORD} is missing`];
  let record, manifest;
  try {
    record = JSON.parse(tree.read(RECORD));
    manifest = JSON.parse(tree.read(MANIFEST));
  } catch {
    return [`${RECORD} or ${MANIFEST} is not valid JSON`];
  }
  const problems = [];
  if (record.chainId !== 196 || manifest.chainId !== 196) problems.push("chainId must be 196 in both records");
  if (record.version !== manifest.version) problems.push(`version ${safe(manifest.version)} is not the signed-off ${safe(record.version)}`);
  if (record.launchpadTokenCreationCodeSha256 !== manifest.launchpadTokenCreationCodeSha256) problems.push("LaunchpadToken creation code hash is not the signed-off one");
  if (!/^[0-9a-f]{40}$/.test(record.sourceCommit ?? "")) problems.push("sourceCommit must be a full commit hash");
  const now = rolesOf(manifest);
  const signed = record.roles ?? {};
  for (const role of new Set([...Object.keys(now), ...Object.keys(signed)])) {
    if (now[role] !== signed[role]) problems.push(`${safe(role)}: ${MANIFEST} has ${safe(now[role])}, signed off is ${safe(signed[role])}`);
  }
  const files = filesOf(tree);
  for (const file of new Set([...Object.keys(files), ...Object.keys(record.files ?? {})])) {
    const a = files[file];
    const b = record.files?.[file];
    if (a?.sha256 !== b?.sha256) {
      problems.push(`${safe(file)}: ${a ? a.addresses : 0} address(es) in the code, ${b ? b.addresses : 0} signed off, and the lists differ`);
    }
  }
  return problems;
}

export function changedFiles(base, head) {
  const all = new Set([...base.list(), ...head.list()]);
  return [...all].filter((f) => base.oid(f) !== head.oid(f) || base.mode(f) !== head.mode(f)).sort();
}

/** What changed between two trees that the owner must look at: category -> lines. */
export function review(base, head) {
  const found = Object.fromEntries(Object.keys(LABELS).map((k) => [k, []]));
  for (const file of changedFiles(base, head)) {
    for (const [kind, rule] of Object.entries(RULES)) if (rule.test(file)) found[kind].push(safe(file));
    if (file === RECORD) found.addresses.push(`${file} (the signed-off record itself)`);
    if (!isCovered(file)) continue;
    const before = base.has(file) ? base.read(file) : "";
    const after = head.has(file) ? head.read(file) : "";
    if (!RULES.transactions.test(file) && (SENDS_TRANSACTIONS.test(before) || SENDS_TRANSACTIONS.test(after))) found.transactions.push(safe(file));
    const a = addressesIn(before);
    const b = addressesIn(after);
    if (hashList(a) === hashList(b)) continue;
    const added = [...new Set(b.filter((x) => !a.includes(x)))];
    const removed = [...new Set(a.filter((x) => !b.includes(x)))];
    const show = (list) => list.slice(0, 20).join(", ") + (list.length > 20 ? ` and ${list.length - 20} more` : "");
    found.addresses.push(`${safe(file)}:${added.length ? ` NEW ${show(added)}` : ""}${removed.length ? ` REMOVED ${show(removed)}` : ""}${added.length || removed.length ? "" : " same addresses in a different order or number"}`);
  }
  return found;
}

export function headline(found) {
  const kinds = Object.keys(LABELS).filter((k) => found[k].length);
  return kinds.length ? `OWNER, READ BEFORE MERGING: this changes ${kinds.map((k) => LABELS[k]).join(", ")}` : "";
}

export function write(tree, repo, sourceCommit) {
  if (sourceCommit !== undefined && !/^[0-9a-f]{40}$/.test(sourceCommit)) throw new Error("--source-commit must be a full commit hash (40 characters)");
  const manifest = JSON.parse(tree.read(MANIFEST));
  const old = tree.has(RECORD) ? JSON.parse(tree.read(RECORD)) : {};
  const record = {
    readme:
      "Signed-off addresses. CI fails when an address in the code differs from this file. Only change it when the owner has checked every new address on the explorer. Update: node scripts/ci/address-guard.mjs --write",
    chainId: manifest.chainId,
    version: manifest.version,
    sourceCommit: sourceCommit ?? old.sourceCommit ?? "",
    launchpadTokenCreationCodeSha256: manifest.launchpadTokenCreationCodeSha256,
    roles: rolesOf(manifest),
    files: filesOf(tree),
  };
  fs.writeFileSync(path.join(repo, RECORD), JSON.stringify(record, null, 2) + "\n");
  if (old.version && old.version !== manifest.version && !sourceCommit) console.log(`Version changed to ${manifest.version}: run this again with --source-commit <the commit that was deployed>.`);
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function main(argv) {
  const repo = path.resolve(option(argv, "--repo") ?? repoRoot);
  if (argv.includes("--write")) {
    write(workingTree(repo), repo, argv.includes("--source-commit") ? option(argv, "--source-commit") ?? "" : undefined);
    console.log(`wrote ${RECORD}`);
    return;
  }
  let tree, summary = [], unrecorded = false;
  if (argv.includes("--review")) {
    const base = option(argv, "--base");
    const head = option(argv, "--head");
    if (![base, head].every((r) => /^[0-9a-f]{40}$/.test(r ?? ""))) throw new Error("--base and --head must be full commit hashes");
    // Look at what main would contain after the merge. On a conflict GitHub cannot merge either, so use the branch.
    let merged = head;
    try {
      merged = git(repo, ["merge-tree", "--write-tree", base, head]).split("\n")[0].trim();
    } catch {
      summary.push("This branch conflicts with its target. The checks below look at the branch on its own.", "");
    }
    tree = treeAtRef(repo, merged);
    const before = treeAtRef(repo, base);
    // A target branch that never had the record (develop, until main is merged into it) has nothing to compare with.
    // main has it, so nothing reaches the live site this way. Deleting the record from a branch that has it still fails.
    unrecorded = !before.has(RECORD) && !tree.has(RECORD);
    const found = review(before, tree);
    const title = headline(found);
    output("headline", title);
    output("notice", title ? "true" : "false");
    summary.push(title ? `# ${title}` : "# No addresses, security headers, workflows, dependencies or transaction code changed", "");
    for (const [kind, lines] of Object.entries(found)) {
      if (!lines.length) continue;
      summary.push(`## ${LABELS[kind]} (${lines.length})`, "", "```", ...lines.slice(0, 100), ...(lines.length > 100 ? [`and ${lines.length - 100} more`] : []), "```", "");
      console.log(`::warning title=Owner check needed::This pull request changes ${LABELS[kind]}: ${lines.length} item(s). See the summary of this run.`);
    }
  } else if (argv.includes("--check")) {
    const ref = option(argv, "--ref");
    tree = ref ? treeAtRef(repo, ref) : workingTree(repo);
  } else throw new Error("use --check, --review or --write (see the top of this file)");

  const problems = unrecorded ? [] : check(tree);
  if (unrecorded) {
    summary.push(`The target branch has no ${RECORD} yet, so addresses were not checked. Merge main into it to turn the check on.`);
    console.log("::warning title=Addresses not checked::The target branch has no signed-off record yet. Merge main into it to turn the check on.");
  } else if (problems.length) {
    summary.push("## Addresses do not match the signed-off record", "", "```", ...problems, "```", "", `If the owner has checked the new addresses, run \`node scripts/ci/address-guard.mjs --write\` and commit ${RECORD}.`);
    console.error(`Address guard failed:\n- ${problems.join("\n- ")}`);
    console.log("::error title=Unsigned address change::Addresses in the code do not match .github/signed-off-addresses.json. Do not merge until the owner has checked them.");
    process.exitCode = 1;
  } else {
    summary.push("Every address in the code matches the signed-off record.");
    console.log(`Address guard passed: ${Object.keys(filesOf(tree)).length} files match ${RECORD}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join("\n") + "\n");
}

if (isMain(import.meta)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error("address-guard: " + safe(e.message, 400));
    process.exit(1);
  }
}
