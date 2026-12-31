/**
 * Keeper alerts and heartbeat for always-on hosting.
 *
 * Alerts are written to stderr and appended to a local JSONL file, and, when
 * KEEPER_ALERT_WEBHOOK_URL is set, POSTed as JSON (works with Slack/Discord
 * incoming webhooks via the "text"/"content" fields, or any JSON endpoint).
 *
 * Conditions:
 *  - low_balance: keeper OKB below KEEPER_LOW_BALANCE_WARN_WEI, or run aborted
 *    because the balance is below the reserve.
 *  - repeated_failure: KEEPER_ALERT_AFTER_FAILURES (default 2) failed runs in a row.
 *  - stopped: the daemon is shutting down (signal or fatal error).
 *  - parked_fees: token-side fees stayed parked at the end of a run.
 *  - recovered: a healthy run after an alert condition cleared.
 *
 * A process that is killed or a host that dies cannot send "stopped" itself, so
 * each successful tick also pings KEEPER_HEARTBEAT_URL (a dead-man's-switch such
 * as a healthchecks.io check). The monitor alerts when pings stop.
 *
 * Alerts are de-duplicated: one alert per condition until it clears, and never
 * more often than KEEPER_ALERT_COOLDOWN_SECONDS (default 3600) for the same condition.
 * Webhook URLs are never logged.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type AlertKind =
  | "low_balance"
  | "repeated_failure"
  | "stopped"
  | "parked_fees"
  | "recovered"
  // Sent by the read-only watcher (watch.ts).
  | "watch_started"
  | "ownership"
  | "treasury_or_keeper"
  | "main_token"
  | "launches"
  | "admin_setting"
  | "fee_movement"
  | "keeper_spend"
  | "shortfall"
  | "bytecode"
  | "watch_gap";

export interface AlertConfig {
  webhookUrl?: string;
  heartbeatUrl?: string;
  alertLogPath: string;
  heartbeatPath: string;
  afterFailures: number;
  cooldownSeconds: number;
  timeoutMs: number;
}

export interface AlertStateSnapshot {
  consecutiveFailures: number;
  active: Record<string, number>;
}

export interface TickSummary {
  failed: boolean;
  dryRun: boolean;
  keeperBalanceWei: string | null;
  lowBalance: boolean;
  failureReason?: string;
  parkedWarnings: string[];
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function loadAlertConfig(env: Record<string, string | undefined>, statePath: string): AlertConfig {
  const int = (v: string | undefined, d: number) => {
    const n = v === undefined || v === "" ? d : Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
  };
  const dir = statePath.includes("/") ? statePath.slice(0, statePath.lastIndexOf("/")) : ".";
  return {
    webhookUrl: env.KEEPER_ALERT_WEBHOOK_URL?.trim() || undefined,
    heartbeatUrl: env.KEEPER_HEARTBEAT_URL?.trim() || undefined,
    alertLogPath: env.KEEPER_ALERT_LOG_PATH?.trim() || dir + "/alerts.jsonl",
    heartbeatPath: env.KEEPER_HEARTBEAT_PATH?.trim() || dir + "/heartbeat.json",
    afterFailures: int(env.KEEPER_ALERT_AFTER_FAILURES, 2),
    cooldownSeconds: int(env.KEEPER_ALERT_COOLDOWN_SECONDS, 3600),
    timeoutMs: int(env.KEEPER_ALERT_TIMEOUT_MS, 10_000),
  };
}

async function postJson(url: string, body: unknown, timeoutMs: number, log: (m: string) => void, fetchFn: FetchLike): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) log("alert delivery failed: HTTP " + res.status);
  } catch {
    log("alert delivery failed: network error or timeout");
  } finally {
    clearTimeout(timer);
  }
}

/** Pings the heartbeat monitor: the plain URL when all is well, the URL plus /fail otherwise. */
export async function sendHeartbeat(
  cfg: Pick<AlertConfig, "heartbeatUrl" | "timeoutMs">,
  body: { failed: boolean } & Record<string, unknown>,
  log: (m: string) => void = (m) => console.error(m),
  fetchFn: FetchLike = (u, i) => fetch(u, i),
): Promise<void> {
  if (!cfg.heartbeatUrl) return;
  await postJson(body.failed ? cfg.heartbeatUrl.replace(/\/$/, "") + "/fail" : cfg.heartbeatUrl, body, cfg.timeoutMs, log, fetchFn);
}

export class Alerter {
  consecutiveFailures = 0;
  private active = new Map<AlertKind, number>();
  readonly sent: { kind: AlertKind; message: string }[] = [];

  constructor(
    readonly cfg: AlertConfig,
    private readonly log: (m: string) => void = () => {},
    private readonly fetchFn: FetchLike = (u, i) => fetch(u, i),
    private readonly now: () => number = () => Date.now(),
    initialState?: AlertStateSnapshot,
  ) {
    if (initialState) {
      if (Number.isFinite(initialState.consecutiveFailures) && initialState.consecutiveFailures > 0) {
        this.consecutiveFailures = Math.floor(initialState.consecutiveFailures);
      }
      if (initialState.active && typeof initialState.active === "object") {
        for (const [k, v] of Object.entries(initialState.active)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            this.active.set(k as AlertKind, v);
          }
        }
      }
    }
  }

  snapshot(): AlertStateSnapshot {
    const active: Record<string, number> = {};
    for (const [k, v] of this.active.entries()) active[k] = v;
    return { consecutiveFailures: this.consecutiveFailures, active };
  }

  private post(url: string, body: unknown): Promise<void> {
    return postJson(url, body, this.cfg.timeoutMs, this.log, this.fetchFn);
  }

  async alert(kind: AlertKind, message: string, details: Record<string, unknown> = {}): Promise<boolean> {
    const t = this.now();
    const last = this.active.get(kind);
    if (kind !== "stopped" && last !== undefined && t - last < this.cfg.cooldownSeconds * 1000) return false;
    this.active.set(kind, t);
    const at = new Date(t).toISOString();
    const text = "[okpad-keeper] " + kind + ": " + message;
    this.sent.push({ kind, message });
    this.log("ALERT " + text);
    try {
      mkdirSync(dirname(this.cfg.alertLogPath), { recursive: true });
      appendFileSync(this.cfg.alertLogPath, JSON.stringify({ at, kind, message, ...details }) + "\n");
    } catch {
      // Local alert log is best-effort.
    }
    if (this.cfg.webhookUrl) {
      await this.post(this.cfg.webhookUrl, { text, content: text, source: "okpad-keeper", kind, message, at, ...details });
    }
    return true;
  }

  async clear(kind: AlertKind): Promise<void> {
    if (this.active.delete(kind)) {
      await this.alert("recovered", kind + " cleared", { cleared: kind });
    }
  }

  private async alertRepeatedFailure(reason?: string): Promise<void> {
    await this.alert(
      "repeated_failure",
      this.consecutiveFailures + " keeper runs failed in a row" + (reason ? ": " + reason : ""),
      { consecutiveFailures: this.consecutiveFailures },
    );
  }

  /** For a run that was stopped before it could report: counts the failure and leaves other alerts as they are. */
  async recordFailure(reason: string): Promise<void> {
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.cfg.afterFailures) await this.alertRepeatedFailure(reason);
  }

  /** Call after every tick (or failed tick). */
  async onTick(s: TickSummary): Promise<void> {
    if (s.failed) this.consecutiveFailures++;
    else this.consecutiveFailures = 0;

    if (s.lowBalance) {
      await this.alert("low_balance", "keeper wallet OKB is low (" + (s.keeperBalanceWei ?? "unknown") + " wei); refill soon", {
        keeperBalanceWei: s.keeperBalanceWei,
      });
    } else if (s.keeperBalanceWei !== null) {
      await this.clear("low_balance");
    }

    if (this.consecutiveFailures >= this.cfg.afterFailures) {
      await this.alertRepeatedFailure(s.failureReason);
    } else if (!s.failed) {
      await this.clear("repeated_failure");
    }

    if (s.parkedWarnings.length > 0) {
      await this.alert("parked_fees", s.parkedWarnings.length + " token(s) still have parked token-side fees", {
        warnings: s.parkedWarnings,
      });
    } else {
      await this.clear("parked_fees");
    }

    const hb = {
      at: new Date(this.now()).toISOString(),
      failed: s.failed,
      dryRun: s.dryRun,
      consecutiveFailures: this.consecutiveFailures,
    };
    try {
      mkdirSync(dirname(this.cfg.heartbeatPath), { recursive: true });
      writeFileSync(this.cfg.heartbeatPath, JSON.stringify(hb) + "\n");
    } catch {
      // Heartbeat file is best-effort.
    }
    await sendHeartbeat(this.cfg, hb, this.log, this.fetchFn);
  }

  async onStop(reason: string): Promise<void> {
    await this.alert("stopped", "keeper daemon stopped: " + reason);
  }
}
