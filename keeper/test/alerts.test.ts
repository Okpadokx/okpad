import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Alerter, loadAlertConfig } from "../src/alerts.js";

function setup(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "alerts-"));
  const posts: { url: string; body: any }[] = [];
  const cfg = loadAlertConfig(
    { KEEPER_ALERT_WEBHOOK_URL: "https://hooks.example/secret-path", KEEPER_HEARTBEAT_URL: "https://hc.example/uuid", ...env },
    join(dir, "state.json"),
  );
  let clock = 1_000_000;
  const alerter = new Alerter(
    cfg,
    () => {},
    async (url, init) => {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("ok", { status: 200 });
    },
    () => clock,
  );
  return { dir, posts, alerter, cfg, advance: (ms: number) => (clock += ms) };
}

const ok = { failed: false, dryRun: false, keeperBalanceWei: "10000000000000000", lowBalance: false, parkedWarnings: [] };

test("alerts after two failed runs in a row, once, and reports recovery", async () => {
  const s = setup();
  await s.alerter.onTick({ ...ok, failed: true, failureReason: "rpc down" });
  assert.equal(s.alerter.sent.filter((a) => a.kind === "repeated_failure").length, 0, "one failure does not alert");
  await s.alerter.onTick({ ...ok, failed: true, failureReason: "rpc down" });
  assert.equal(s.alerter.sent.filter((a) => a.kind === "repeated_failure").length, 1);
  await s.alerter.onTick({ ...ok, failed: true });
  assert.equal(s.alerter.sent.filter((a) => a.kind === "repeated_failure").length, 1, "no repeat within cooldown");
  await s.alerter.onTick(ok);
  assert.ok(s.alerter.sent.some((a) => a.kind === "recovered" && a.message.startsWith("repeated_failure")));
  const webhook = s.posts.filter((p) => p.url === "https://hooks.example/secret-path");
  assert.ok(webhook.length >= 2);
  assert.match(webhook[0]!.body.text, /repeated_failure/);
});

test("low balance and parked fees alert, heartbeat pings on success and /fail on failure", async () => {
  const s = setup();
  await s.alerter.onTick({ ...ok, lowBalance: true, keeperBalanceWei: "1000" });
  assert.equal(s.alerter.sent.filter((a) => a.kind === "low_balance").length, 1);
  await s.alerter.onTick({ ...ok, parkedWarnings: ["parked token fees still parked for X"] });
  assert.equal(s.alerter.sent.filter((a) => a.kind === "parked_fees").length, 1);
  assert.ok(s.posts.some((p) => p.url === "https://hc.example/uuid"));
  await s.alerter.onTick({ ...ok, failed: true });
  assert.ok(s.posts.some((p) => p.url === "https://hc.example/uuid/fail"));
  assert.ok(existsSync(s.cfg.heartbeatPath));
  const log = readFileSync(s.cfg.alertLogPath, "utf8");
  assert.match(log, /low_balance/);
  assert.ok(!log.includes("secret-path"), "webhook URL never written");
});

test("daemon stop sends a stopped alert", async () => {
  const s = setup();
  await s.alerter.onStop("SIGTERM");
  assert.deepEqual(s.alerter.sent.map((a) => a.kind), ["stopped"]);
});

test("alert defaults: two failures, webhook optional", () => {
  const c = loadAlertConfig({}, "keeper-data/state.json");
  assert.equal(c.afterFailures, 2);
  assert.equal(c.webhookUrl, undefined);
  assert.equal(c.heartbeatPath, "keeper-data/heartbeat.json");
});
