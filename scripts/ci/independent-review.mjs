#!/usr/bin/env node
/**
 * Production gate: a pull request to main needs one evidence review of the current head commit
 * from a reviewer that did not write the change. A diff comment with no proof does not count.
 * Only a CHANGES_REQUESTED review blocks. Later nits on the same commit are ignored.
 */
import fs from "node:fs";
import { isMain, safe } from "./lib.mjs";

/** Installed reviewers, keyed by the branch prefixes they write from. */
export const REVIEWERS = [
  { login: "chatgpt-codex-connector[bot]", writesFrom: ["codex/"] },
  { login: "cursor[bot]", writesFrom: ["cursor/"] },
];

const PASSING_STATES = new Set(["APPROVED", "COMMENTED"]);

export function writerFamily(headRef) {
  const ref = String(headRef ?? "");
  return REVIEWERS.find((r) => r.writesFrom.some((prefix) => ref.startsWith(prefix))) ?? null;
}

export function isIndependentReviewer(headRef, login, authorLogin) {
  const name = String(login ?? "");
  if (!name) return false;
  // The Actions reviewer is never the pull request author.
  if (name === "github-actions[bot]" || name === "github-actions") return true;
  if (authorLogin && name === authorLogin) return false;
  const writer = writerFamily(headRef);
  if (writer && writer.login === name) return false;
  if (REVIEWERS.some((r) => r.login === name)) return true;
  // A human or separate account that is not the pull request author.
  return Boolean(authorLogin) && name !== authorLogin;
}

/** Evidence means the reviewer ran something and posted the proof, not a list of style nits. */
export function hasEvidence(body) {
  const text = String(body ?? "");
  if (!/\bEvidence\b/i.test(text)) return false;
  return /```[\s\S]+```/.test(text) || /!\[[^\]]*\]\([^)]+\)/.test(text);
}

/**
 * Latest review per independent reviewer for this commit.
 * Older commits do not count: a new push needs a new look.
 */
export function latestIndependentReviews(reviews, headSha, headRef, authorLogin) {
  const latest = new Map();
  for (const review of reviews) {
    const login = review?.user?.login;
    if (review?.commit_id !== headSha) continue;
    if (!isIndependentReviewer(headRef, login, authorLogin)) continue;
    const prev = latest.get(login);
    if (!prev || String(review.submitted_at ?? "") >= String(prev.submitted_at ?? "")) latest.set(login, review);
  }
  return [...latest.values()];
}

export function evaluateReviews(reviews, headSha, headRef, authorLogin) {
  const latest = latestIndependentReviews(reviews, headSha, headRef, authorLogin);
  const blocking = latest.filter((r) => r.state === "CHANGES_REQUESTED");
  if (blocking.length) {
    return {
      ok: false,
      reason: `Independent reviewer requested changes: ${blocking.map((r) => safe(r.user.login)).join(", ")}`,
    };
  }
  const passed = latest.filter((r) => PASSING_STATES.has(r.state) && hasEvidence(r.body));
  if (passed.length) {
    return {
      ok: true,
      reason: `Evidence review of ${safe(headSha, 12)} by ${passed.map((r) => safe(r.user.login)).join(", ")}`,
    };
  }
  const pendingEvidence = latest.filter((r) => PASSING_STATES.has(r.state) && !hasEvidence(r.body));
  if (pendingEvidence.length) {
    return {
      ok: false,
      pending: true,
      reason: `Review of ${safe(headSha, 12)} has no evidence block yet`,
    };
  }
  return {
    ok: false,
    pending: true,
    reason: `No evidence review of ${safe(headSha, 12)} yet`,
  };
}

async function github(token, path) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "okpad-independent-review",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub ${safe(path)} returned ${res.status}`);
  }
  return { json: text ? JSON.parse(text) : null, link: res.headers.get("link") ?? "" };
}

async function listReviews(token, repo, prNumber) {
  const reviews = [];
  let path = `/repos/${repo}/pulls/${prNumber}/reviews?per_page=100`;
  while (path) {
    const { json, link } = await github(token, path);
    if (!Array.isArray(json)) throw new Error("GitHub reviews response was not a list");
    reviews.push(...json);
    const next = /<([^>]+)>;\s*rel="next"/.exec(link);
    path = next ? next[1].replace("https://api.github.com", "") : "";
  }
  return reviews;
}

function readEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is missing");
  return JSON.parse(fs.readFileSync(eventPath, "utf8"));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForIndependentReview({
  token,
  repo,
  prNumber,
  headSha,
  headRef,
  authorLogin,
  timeoutMs = 12 * 60 * 1000,
  intervalMs = 20 * 1000,
  now = () => Date.now(),
  list = listReviews,
} = {}) {
  const deadline = now() + timeoutMs;
  let last = { ok: false, pending: true, reason: "No review loaded yet" };
  while (now() <= deadline) {
    const reviews = await list(token, repo, prNumber);
    last = evaluateReviews(reviews, headSha, headRef, authorLogin);
    if (last.ok || !last.pending) return last;
    if (now() + intervalMs > deadline) break;
    await sleep(intervalMs);
  }
  return last.ok ? last : { ok: false, reason: last.reason };
}

if (isMain(import.meta)) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.REPO;
  if (!token) {
    console.error("GITHUB_TOKEN is missing");
    process.exit(1);
  }
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error("REPO must be owner/name");
    process.exit(1);
  }
  const event = readEvent();
  const pr = event.pull_request;
  if (!pr) {
    console.error("This check only runs on a pull request");
    process.exit(1);
  }
  const result = await waitForIndependentReview({
    token,
    repo,
    prNumber: pr.number,
    headSha: pr.head.sha,
    headRef: pr.head.ref,
    authorLogin: pr.user?.login,
  });
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
  console.log(result.reason);
}
