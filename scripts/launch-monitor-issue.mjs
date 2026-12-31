#!/usr/bin/env node
/**
 * Opens, updates, or closes a single GitHub issue labeled "monitor".
 * Uses GITHUB_TOKEN / GH_TOKEN. Does not create a second open issue.
 *
 *   node scripts/launch-monitor-issue.mjs --result monitor-result.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ISSUE_LABEL, ISSUE_TITLE, issueBody, planIssueSync } from "./launch-monitor.mjs";

const API = "https://api.github.com";

function token() {
  return process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
}

function repo() {
  return process.env.GITHUB_REPOSITORY || "";
}

async function gh(method, pathname, body) {
  const res = await fetch(API + pathname, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token()}`,
      "user-agent": "okpad-launch-monitor",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = new Error(`GitHub ${method} ${pathname}: HTTP ${res.status} ${data?.message || ""}`.trim());
    err.status = res.status;
    throw err;
  }
  return data;
}

async function ensureLabel(ownerRepo) {
  try {
    await gh("GET", `/repos/${ownerRepo}/labels/${ISSUE_LABEL}`);
  } catch (err) {
    if (err.status !== 404) throw err;
    await gh("POST", `/repos/${ownerRepo}/labels`, {
      name: ISSUE_LABEL,
      color: "BFD4F2",
      description: "Launch-day monitor",
    });
  }
}

async function listMonitorIssues(ownerRepo) {
  const issues = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await gh(
      "GET",
      `/repos/${ownerRepo}/issues?labels=${ISSUE_LABEL}&state=all&per_page=100&page=${page}`,
    );
    if (!Array.isArray(batch) || batch.length === 0) break;
    issues.push(...batch);
    if (batch.length < 100) break;
  }
  return issues;
}

export async function syncIssue(result, { runUrl } = {}) {
  const ownerRepo = repo();
  if (!token() || !ownerRepo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY are required");
  await ensureLabel(ownerRepo);
  const issues = await listMonitorIssues(ownerRepo);
  const plan = planIssueSync(result, issues);
  const body = issueBody(result, runUrl);

  if (plan.action === "none") return plan;

  if (plan.action === "create") {
    const created = await gh("POST", `/repos/${ownerRepo}/issues`, {
      title: ISSUE_TITLE,
      body,
      labels: [ISSUE_LABEL],
    });
    return { ...plan, number: created.number };
  }

  if (plan.action === "update" || plan.action === "reopen") {
    await gh("PATCH", `/repos/${ownerRepo}/issues/${plan.number}`, {
      title: ISSUE_TITLE,
      body,
      state: "open",
      labels: [ISSUE_LABEL],
    });
    for (const extra of plan.extras ?? []) {
      await gh("PATCH", `/repos/${ownerRepo}/issues/${extra}`, { state: "closed" });
    }
    return plan;
  }

  if (plan.action === "close") {
    for (const number of plan.numbers) {
      await gh("POST", `/repos/${ownerRepo}/issues/${number}/comments`, {
        body: `Recovered at ${result.checkedAt}. All launch monitor checks passed.`,
      });
      await gh("PATCH", `/repos/${ownerRepo}/issues/${number}`, { state: "closed" });
    }
    return plan;
  }

  return plan;
}

function parseArgs(argv) {
  const out = { result: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--result") out.result = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!out.result) throw new Error("use --result monitor-result.json");
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = JSON.parse(fs.readFileSync(args.result, "utf8"));
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : "";
  const plan = await syncIssue(result, { runUrl });
  console.log(JSON.stringify(plan));
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
