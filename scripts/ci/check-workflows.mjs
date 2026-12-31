#!/usr/bin/env node
/**
 * Workflow guard. Fails when a workflow uses an action that is not pinned to a commit hash, has no top-level
 * permissions, gets write access or a secret it did not have before, uses pull_request_target or workflow_run outside
 * the address guard, puts event data into a shell script, or installs npm packages with their scripts.
 * Line based on purpose: it must run without any package. So YAML that puts several settings on one line in { } is
 * refused: this check could not read it.
 */
import path from "node:path";
import { isMain, option, repoRoot, safe, workingTree } from "./lib.mjs";

const PULL_REQUEST_TARGET_ALLOWED = new Set([".github/workflows/address-guard.yml"]);
const WRITE_ALLOWED = new Set([".github/workflows/dividend-keeper.yml", ".github/workflows/metrics-snapshot.yml"]);
const ISSUES_WRITE_ALLOWED = new Set([".github/workflows/launch-monitor.yml"]);
const SECRETS_ALLOWED = new Map([
  [".github/workflows/dividend-keeper.yml", new Set(["OKPAD_KEEPER_PRIVATE_KEY", "KEEPER_ALERT_WEBHOOK_URL", "KEEPER_HEARTBEAT_URL"])],
  // Read-only watcher: it may send alerts, and never gets the wallet key.
  [".github/workflows/security-watch.yml", new Set(["KEEPER_ALERT_WEBHOOK_URL"])],
]);

/** Lines of shell in run: steps, with their line numbers. */
export function shellLines(text) {
  const out = [];
  let indent = -1;
  text.split("\n").forEach((line, i) => {
    const m = /^(\s*(?:- )?)["']?run["']?\s*:\s*(.*)$/.exec(line);
    if (m) {
      indent = m[1].length;
      if (!/^[|>][+-]?\d*\s*$/.test(m[2])) { out.push([i + 1, m[2]]); indent = -1; }
      return;
    }
    if (indent < 0) return;
    if (line.trim() && line.search(/\S/) <= indent) { indent = -1; return; }
    out.push([i + 1, line]);
  });
  return out;
}

export function checkWorkflow(file, text) {
  const bad = [];
  const say = (n, m) => bad.push(`${file}:${n}: ${m}`);
  const lines = text.split("\n");
  const shell = new Set(shellLines(text).map(([n]) => n));
  if (!/^permissions:/m.test(text)) say(1, "no top-level permissions");
  lines.forEach((raw, i) => {
    const line = raw.replace(/(^|\s)#.*$/, "");
    const n = i + 1;
    if (!shell.has(n) && /[{[,]\s*["']?[\w-]+["']?\s*:(\s|$)/.test(line.replace(/\$\{\{.*?\}\}/g, "").replace(/"[^"]*"(?!\s*:)|'[^']*'(?!\s*:)/g, ""))) say(n, "write each setting on its own line, not inside { }");
    const uses = /^\s*(?:- )*["']?uses["']?\s*:\s*["']?([^\s"']+)/.exec(line)?.[1];
    if (uses && !uses.startsWith("./") && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(uses)) say(n, `action is not pinned to a full commit hash: ${safe(uses)}`);
    if (/\bpull_request_target\b/.test(line) && !PULL_REQUEST_TARGET_ALLOWED.has(file)) say(n, "pull_request_target is not allowed here");
    if (/\bworkflow_run\b/.test(line)) say(n, "workflow_run is not allowed");
    const writeOk =
      (WRITE_ALLOWED.has(file) && /^\s*contents:\s*write\s*$/.test(line)) ||
      (ISSUES_WRITE_ALLOWED.has(file) && /^\s*issues:\s*write\s*$/.test(line));
    if (/\bwrite-all\b/.test(line) || (/^\s*["']?[\w-]+["']?:\s*["']?write\b/.test(line) && !writeOk)) say(n, "write permission is not allowed here");
    // GitHub reads names in any case, and a # inside quotes is not a comment: look at everything but whole comment lines.
    const whole = /^\s*#/.test(raw) ? "" : raw;
    if (/toJSON\(\s*secrets|\bsecrets\s*\[|\bsecrets\.\*|secrets:\s*inherit/i.test(whole)) say(n, "secrets must be named one by one");
    for (const m of whole.matchAll(/(?<![\w-])secrets\s*\.\s*([\w-]+)/gi)) if (m[1].toUpperCase() !== "GITHUB_TOKEN" && !SECRETS_ALLOWED.get(file)?.has(m[1].toUpperCase())) say(n, `secret ${safe(m[1])} is not allowed here`);
    if (/persist-credentials:\s*["']?true/.test(line)) say(n, "checkout must not keep the token on disk");
    if (/\bself-hosted\b/.test(line)) say(n, "self-hosted runners are not allowed in a public repository");
  });
  for (const [n, line] of shellLines(text)) {
    if (/\$\{\{/.test(line)) say(n, "expression inside a shell script: pass it through env instead");
    if (/\bnpm (ci|install|i)\b/.test(line) && !/--ignore-scripts/.test(line)) say(n, "npm must run with --ignore-scripts");
    if (/\b(npx|npm exec|bunx|pnpm dlx)\b/.test(line)) say(n, "npx downloads code that is not in the lockfile");
    if (/(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(line)) say(n, "do not pipe a download into a shell");
  }
  const checkouts = (text.match(/uses:\s*actions\/checkout@/g) ?? []).length;
  if (checkouts !== (text.match(/persist-credentials:\s*false/g) ?? []).length) say(1, "every checkout needs persist-credentials: false");
  return bad;
}

if (isMain(import.meta)) {
  const tree = workingTree(path.resolve(option(process.argv, "--repo") ?? repoRoot));
  const files = tree.list().filter((f) => /^\.github\/(workflows|actions)\/.*\.ya?ml$/.test(f));
  const bad = files.flatMap((f) => checkWorkflow(f, tree.read(f)));
  if (bad.length) {
    console.error(`Workflow guard failed:\n- ${bad.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`Workflow guard passed: ${files.length} workflows`);
}
