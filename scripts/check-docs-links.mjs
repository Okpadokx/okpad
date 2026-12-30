#!/usr/bin/env node
/**
 * CI check for documentation integrity:
 * 1. Every relative Markdown link in README.md, SECURITY.md, docs/, sdk/, cli/, mcp/, keeper/, indexer/ resolves to an existing file/directory.
 * 2. Every live contract address in README.md, SECURITY.md, and docs/contracts.md matches deployments/xlayer-196.json.
 * 3. README.md stays under 700 words.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const SCAN_ROOTS = [
  "README.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "docs",
  "sdk/README.md",
  "cli/README.md",
  "mcp/README.md",
  "keeper/README.md",
  "indexer/README.md",
  "CHANGELOG.md",
];

function collectMarkdownFiles(entry) {
  const abs = path.join(repoRoot, entry);
  if (!fs.existsSync(abs)) return [];
  const stat = fs.statSync(abs);
  if (stat.isFile()) return abs.endsWith(".md") ? [abs] : [];
  const out = [];
  for (const item of fs.readdirSync(abs, { withFileTypes: true })) {
    if (item.name === "node_modules" || item.name === ".git") continue;
    const child = path.join(entry, item.name);
    if (item.isDirectory()) out.push(...collectMarkdownFiles(child));
    else if (item.name.endsWith(".md")) out.push(path.join(repoRoot, child));
  }
  return out;
}

function stripCodeBlocks(md) {
  return md.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}


function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");
}

function anchorsOf(file) {
  const set = new Set();
  const txt = fs.readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  const seen = {};
  for (const line of txt.split("\n")) {
    const m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (!m) continue;
    let a = slug(m[2]);
    if (seen[a] !== undefined) {
      seen[a] += 1;
      a = `${a}-${seen[a]}`;
    } else {
      seen[a] = 0;
    }
    set.add(a);
  }
  for (const m of txt.matchAll(/id="([^"]+)"/g)) set.add(m[1]);
  return set;
}

const files = SCAN_ROOTS.flatMap(collectMarkdownFiles);
const errors = [];

const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

for (const file of files) {
  const relFile = path.relative(repoRoot, file);
  const content = fs.readFileSync(file, "utf8");
  const stripped = stripCodeBlocks(content);

  for (const match of stripped.matchAll(linkRe)) {
    const rawTarget = match[1];
    if (
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("mailto:") ||
      rawTarget.startsWith("#")
    ) {
      continue;
    }
    const targetPath = rawTarget.split("#")[0].split("?")[0];
    if (!targetPath) continue;
    const resolved = path.resolve(path.dirname(file), targetPath);
    if (!fs.existsSync(resolved)) {
      errors.push(`${relFile}: broken relative link -> ${rawTarget}`);
      continue;
    }
    const hash = rawTarget.includes("#") ? rawTarget.split("#").slice(1).join("#") : "";
    if (hash && resolved.endsWith(".md") && !anchorsOf(resolved).has(decodeURIComponent(hash))) {
      errors.push(`${relFile}: broken anchor -> ${rawTarget}`);
    }
  }
}

// Check live contract addresses in key files against deployments/xlayer-196.json
const deploy = JSON.parse(fs.readFileSync(path.join(repoRoot, "deployments", "xlayer-196.json"), "utf8"));
const requiredAddresses = Object.values(deploy.contracts).map((a) => a.toLowerCase());
const oldV14Addresses = Object.values(deploy.previousV1_4?.contracts || {}).map((a) => a.toLowerCase());

for (const keyFile of ["README.md", "SECURITY.md", "docs/contracts.md"]) {
  const abs = path.join(repoRoot, keyFile);
  if (!fs.existsSync(abs)) {
    errors.push(`Missing required doc: ${keyFile}`);
    continue;
  }
  const text = fs.readFileSync(abs, "utf8").toLowerCase();
  for (const addr of requiredAddresses) {
    if (!text.includes(addr)) {
      errors.push(`${keyFile}: missing live contract address ${addr}`);
    }
  }
  if (keyFile === "README.md" || keyFile === "SECURITY.md") {
    for (const oldAddr of oldV14Addresses) {
      if (text.includes(oldAddr)) {
        errors.push(`${keyFile}: contains superseded V1.4 address ${oldAddr}`);
      }
    }
  }
}

// Word count check on README.md
const readmeText = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
const readmeWords = readmeText.trim().split(/\s+/).filter(Boolean).length;
if (readmeWords >= 700) {
  errors.push(`README.md has ${readmeWords} words (must be under 700)`);
}

if (errors.length > 0) {
  console.error(`Documentation check failed with ${errors.length} error(s):`);
  for (const e of errors) console.error("  -", e);
  process.exit(1);
}

console.log(`Documentation check passed: ${files.length} Markdown files checked, 0 broken links, live addresses verified, README.md is ${readmeWords} words (<700).`);
