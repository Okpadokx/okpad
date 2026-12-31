#!/usr/bin/env node
/**
 * Dependency guard. Fails on: a new package with an install script, a package that does not come from the npm
 * registry, a missing or weak integrity hash, a tarball whose name is not the package's name, a lockfile that does not
 * match package.json, a wallet or signing library without an exact version, install hooks in our own packages, and
 * another package manager's lockfile. Reads files only; nothing is installed.
 */
import path from "node:path";
import { isMain, option, repoRoot, safe, workingTree } from "./lib.mjs";

const REGISTRY = "https://registry.npmjs.org/";
/** Packages known to have an install script. CI installs with --ignore-scripts, so none of these run there. */
export const INSTALL_SCRIPTS_ALLOWED = new Map([
  ["@reown/appkit", "prints a warning when AppKit versions differ (comes with Privy)"],
  ["fsevents", "macOS file watcher, optional, never installed on Linux"],
]);
/** Libraries that build, sign or submit transactions: one exact version, changed only on purpose. */
const EXACT = /^(viem|wagmi|ethers|web3|ox|abitype|@privy-io\/.+|@walletconnect\/.+|@reown\/.+|@solana\/.+|@solana-program\/.+|@noble\/.+|@scure\/.+|@metamask\/.+|@coinbase\/.+)$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const LOCAL_DEPENDENCIES = new Map([["@okpad/sdk", "file:../sdk"]]);
const HOOKS = ["preinstall", "install", "postinstall", "prepare", "preprepare", "postprepare", "prepublish"];
const NPMRC = new Set(["registry=https://registry.npmjs.org/", "ignore-scripts=true", "save-exact=true"]);
const KINDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

const nameFromPath = (p) => p.slice(p.lastIndexOf("node_modules/") + "node_modules/".length);
const sorted = (o) => JSON.stringify(Object.entries(o ?? {}).sort());

export function checkPackage(dir, pkg, lock) {
  const bad = [];
  const say = (m) => bad.push(`${dir}: ${m}`);
  for (const hook of HOOKS) if (pkg.scripts?.[hook]) say(`package.json has an install hook "${hook}"`);
  for (const kind of KINDS) {
    for (const [name, spec] of Object.entries(pkg[kind] ?? {})) {
      if (LOCAL_DEPENDENCIES.get(name) === spec) continue;
      if (!/^[\^~]?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec)) say(`${safe(name)}: "${safe(spec)}" is not a plain registry version`);
      else if (kind !== "peerDependencies" && EXACT.test(name) && !EXACT_VERSION.test(spec)) say(`${safe(name)}: wallet and signing libraries need an exact version, not "${safe(spec)}"`);
    }
  }
  if (!lock) {
    if (KINDS.some((k) => Object.keys(pkg[k] ?? {}).length)) say("package-lock.json is missing");
    return bad;
  }
  if (lock.lockfileVersion !== 3) say("package-lock.json must be lockfileVersion 3");
  const root = lock.packages?.[""] ?? {};
  for (const kind of KINDS) if (sorted(root[kind]) !== sorted(pkg[kind])) say(`package-lock.json does not match package.json (${kind}); run npm install --ignore-scripts and commit both`);

  for (const [where, p] of Object.entries(lock.packages ?? {})) {
    if (where === "" || where === "../sdk" || (p.link && p.resolved === "../sdk")) continue;
    const label = safe(where);
    if (p.link || !where.includes("node_modules/")) { say(`${label}: unexpected local package`); continue; }
    if (p.inBundle) { say(`${label}: bundled inside another package, so it has no hash of its own`); continue; }
    const installed = nameFromPath(where);
    const real = p.name ?? installed;
    if (p.name && p.name !== installed) say(`${label}: is really the package ${safe(p.name)}`);
    if (!p.resolved?.startsWith(`${REGISTRY}${real}/-/${real.split("/").pop()}-`)) say(`${label}: does not come from the npm registry under its own name (${safe(p.resolved ?? "no source")})`);
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(p.integrity ?? "")) say(`${label}: no sha512 integrity hash`);
    if (p.hasInstallScript && !INSTALL_SCRIPTS_ALLOWED.has(real)) say(`${label}@${safe(p.version)}: new install script. Read it, then add it to INSTALL_SCRIPTS_ALLOWED in scripts/ci/check-dependencies.mjs`);
  }
  return bad;
}

export function checkTree(tree) {
  const bad = [];
  let count = 0;
  for (const file of tree.list()) {
    const name = path.posix.basename(file);
    if (/^(yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|npm-shrinkwrap\.json|\.yarnrc(\.yml)?|\.pnpmfile\.c?js)$/.test(name)) bad.push(`${safe(file)}: only npm with package-lock.json is used here`);
    if (name === ".npmrc") for (const line of tree.read(file).split("\n")) if (line.trim() && !line.startsWith("#") && !NPMRC.has(line.trim())) bad.push(`${safe(file)}: unexpected setting (not shown, it may hold a token)`);
    if (name !== "package.json" || file.includes("node_modules/")) continue;
    count++;
    const dir = path.posix.dirname(file);
    const lockFile = path.posix.join(dir, "package-lock.json");
    try {
      bad.push(...checkPackage(dir, JSON.parse(tree.read(file)), tree.has(lockFile) ? JSON.parse(tree.read(lockFile)) : undefined));
    } catch {
      bad.push(`${safe(dir)}: package.json or package-lock.json is not valid`);
    }
  }
  return { bad, count };
}

if (isMain(import.meta)) {
  const { bad, count } = checkTree(workingTree(path.resolve(option(process.argv, "--repo") ?? repoRoot)));
  if (bad.length) {
    console.error(`Dependency guard failed:\n- ${bad.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`Dependency guard passed: ${count} packages`);
}
