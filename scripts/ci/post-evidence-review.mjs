#!/usr/bin/env node
/**
 * One independent review pass for a pull request to main.
 * GitHub Actions runs the verify-okpad checks and posts the evidence review as github-actions[bot].
 * No extra secret is required. If the token cannot post a review, fail with the owner setting to change.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isMain, repoRoot, safe } from "./lib.mjs";
import { evaluateReviews, hasEvidence } from "./independent-review.mjs";

const PERMISSION_HELP = [
  "Independent review could not post as github-actions[bot].",
  "No extra secret is required.",
  "Dev: open Settings > Actions > General > Workflow permissions and choose Read and write permissions.",
  "The Production gate workflow requests pull-requests: write so it can post one evidence review.",
].join(" ");

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: opts.cwd || repoRoot,
    env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` },
    timeout: opts.timeout ?? 300000,
  });
  return {
    ok: result.status === 0,
    status: result.status,
    out: `${result.stdout || ""}${result.stderr || ""}${result.error ? String(result.error.message || result.error) : ""}`.trim(),
  };
}

export function buildReviewBody({ sha, intent, evidence, screenshot, blocking }) {
  const verdict = blocking.length ? "fail" : "pass";
  const event = blocking.length ? "REQUEST_CHANGES" : "COMMENT";
  const body = [
    `Evidence review of ${sha}`,
    `Intent: ${intent}`,
    "Evidence:",
    "```",
    evidence.trim(),
    "```",
    screenshot ? `Screenshot: ${screenshot}` : "Screenshot: none",
    `Blocking issues: ${blocking.length ? blocking.join("; ") : "none"}`,
    `Verdict: ${verdict}`,
  ].join("\n");
  return { body, event, verdict };
}

async function github(token, method, pathName, payload) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`https://api.github.com${pathName}`, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "okpad-independent-review",
          Connection: "close",
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, json: text ? JSON.parse(text) : null };
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw lastError;
}

async function listReviews(token, repo, prNumber) {
  const reviews = [];
  let pathName = `/repos/${repo}/pulls/${prNumber}/reviews?per_page=100`;
  while (pathName) {
    const res = await github(token, "GET", pathName);
    if (!res.ok || !Array.isArray(res.json)) throw new Error(`GitHub reviews returned ${res.status}`);
    reviews.push(...res.json);
    pathName = "";
  }
  return reviews;
}

function readEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is missing");
  return JSON.parse(fs.readFileSync(eventPath, "utf8"));
}

export async function postEvidenceReview({ token, repo, pr, runChecks = defaultChecks } = {}) {
  if (!token) {
    return { ok: false, reason: "GITHUB_TOKEN is missing. No extra secret is required; the workflow token must be present." };
  }
  const reviews = await listReviews(token, repo, pr.number);
  const existing = evaluateReviews(reviews, pr.head.sha, pr.head.ref, pr.user?.login);
  const already = reviews.some((review) => {
    const login = review?.user?.login;
    return review?.commit_id === pr.head.sha && (login === "github-actions[bot]" || login === "github-actions") && hasEvidence(review.body);
  });
  if (already) return existing.ok ? existing : { ok: false, reason: existing.reason };

  const result = await runChecks();
  console.log(result.blocking.length ? `checks failed: ${result.blocking.join("; ")}` : "checks passed");
  const built = buildReviewBody({
    sha: pr.head.sha,
    intent: (pr.title || "pull request").slice(0, 200),
    evidence: result.evidence.slice(0, 60000),
    screenshot: result.screenshot,
    blocking: result.blocking,
  });
  if (!hasEvidence(built.body)) return { ok: false, reason: "Review body is missing an Evidence block" };

  let posted;
  try {
    posted = await github(token, "POST", `/repos/${repo}/pulls/${pr.number}/reviews`, {
      commit_id: pr.head.sha,
      body: built.body,
      event: built.event,
    });
  } catch (err) {
    return { ok: false, reason: `Could not post the evidence review: ${safe(err?.cause?.code || err?.message || err)}` };
  }
  if (posted.status === 403 || posted.status === 401) {
    return { ok: false, reason: PERMISSION_HELP };
  }
  if (!posted.ok) {
    return { ok: false, reason: `GitHub refused the evidence review (${posted.status})` };
  }
  if (result.blocking.length) {
    return { ok: false, reason: `Independent review blocked: ${result.blocking.join("; ")}` };
  }
  return { ok: true, reason: `Evidence review of ${safe(pr.head.sha, 12)} by github-actions[bot]` };
}

async function defaultChecks() {
  const blocking = [];
  const chunks = [];
  const skill = "node .cursor/skills/verify-okpad/scripts/control.mjs";
  process.env.VERIFY_RUN_ID = process.env.VERIFY_RUN_ID || `ci-${process.env.GITHUB_RUN_ID || "local"}`;

  const steps = [
    ["review tests", "node", ["--test", "scripts/ci/test/independent-review.test.mjs"]],
    ["web typecheck", "npm", ["run", "typecheck"], { cwd: path.join(repoRoot, "web") }],
    ["contracts", "bash", ["-lc", `${skill} contracts`]],
    ["launch", "bash", ["-lc", `${skill} launch`]],
    ["drive-launch", "bash", ["-lc", `${skill} drive-launch`]],
    ["fork-launch", "bash", ["-lc", `${skill} fork-launch`]],
  ];
  for (const [name, cmd, args, opts] of steps) {
    const result = run(cmd, args, opts);
    chunks.push(`$ ${name}\n${result.out || `(exit ${result.status})`}`);
    console.log(`${name}: ${result.ok ? "pass" : "fail"}`);
    if (!result.ok) {
      console.log((result.out || "").slice(-1500));
      blocking.push(`${name} failed`);
    }
  }
  run("bash", ["-lc", `${skill} cleanup`]);
  const screenshot = path.join(repoRoot, ".cursor/skills/verify-okpad/artifacts", process.env.VERIFY_RUN_ID, "launch-connect.png");
  return {
    evidence: chunks.join("\n\n"),
    screenshot: fs.existsSync(screenshot) ? screenshot : "",
    blocking,
  };
}

if (isMain(import.meta)) {
  const event = readEvent();
  const pr = event.pull_request;
  if (!pr) {
    console.error("This check only runs on a pull request");
    process.exit(1);
  }
  const result = await postEvidenceReview({
    token: process.env.GITHUB_TOKEN,
    repo: process.env.REPO,
    pr,
  });
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
  console.log(result.reason);
}
