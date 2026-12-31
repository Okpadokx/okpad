/**
 * Limits on stored token reports. Nothing already stored is ever pushed out: when a token or a
 * reporter reaches a cap, the new report is refused, so spam cannot delete earlier reports.
 */
export const MAX_REPORTS_PER_TOKEN = 25;
export const MAX_REPORTS_PER_REPORTER = 10;
export const REPORTER_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ReportOutcome = "saved" | "duplicate" | "token-full" | "reporter-full";

export type ReportMeta = {
  token: string;
  /** Hashed IP address, or "" when unknown. */
  reporterKey: string;
  createdAt: number;
};

/** Decides whether a report is stored, given what is stored already. */
export function admitReport(stored: readonly ReportMeta[], next: ReportMeta): ReportOutcome {
  const token = next.token.toLowerCase();
  const cutoff = next.createdAt - REPORTER_WINDOW_MS;
  let forToken = 0;
  let fromReporter = 0;
  for (const row of stored) {
    const sameToken = row.token.toLowerCase() === token;
    if (sameToken) forToken += 1;
    if (next.reporterKey && row.reporterKey === next.reporterKey && row.createdAt > cutoff) {
      if (sameToken) return "duplicate";
      fromReporter += 1;
    }
  }
  if (forToken >= MAX_REPORTS_PER_TOKEN) return "token-full";
  if (fromReporter >= MAX_REPORTS_PER_REPORTER) return "reporter-full";
  return "saved";
}

/** Takes one row per token in turn (newest first), so a heavily reported token cannot hide the others. */
export function pickFairReports<T>(rows: readonly T[], limit: number, tokenOf: (row: T) => string): T[] {
  const byToken = new Map<string, T[]>();
  for (const row of rows) {
    const key = tokenOf(row);
    const list = byToken.get(key);
    if (list) list.push(row);
    else byToken.set(key, [row]);
  }
  const out: T[] = [];
  for (let depth = 0; out.length < limit; depth += 1) {
    let added = false;
    for (const list of byToken.values()) {
      if (depth >= list.length) continue;
      out.push(list[depth]!);
      added = true;
      if (out.length >= limit) break;
    }
    if (!added) break;
  }
  return out;
}

const INVERTED_TS_BASE = 9_999_999_999_999;
const NAME_RE = /^(\d{13})-(0x[0-9a-f]{40})-([0-9a-f]{16}|none)-/;

/** File name for one report. Newest sorts first, and the caps can be checked from names alone. */
export function blobReportName(report: { id: string; tokenAddress: string; createdAt: number }, reporterKey: string): string {
  const inverted = String(Math.max(0, INVERTED_TS_BASE - report.createdAt)).padStart(13, "0");
  const id = report.id.replace(/[^a-zA-Z0-9_-]/g, "");
  return [inverted, report.tokenAddress.toLowerCase(), reporterKey || "none", id].join("-") + ".json";
}

/** Reads the token, reporter and time back from a file name. Null for reports saved in the older format. */
export function parseBlobReportName(name: string): ReportMeta | null {
  const match = NAME_RE.exec(name);
  if (!match) return null;
  return {
    token: match[2]!,
    reporterKey: match[3] === "none" ? "" : match[3]!,
    createdAt: INVERTED_TS_BASE - Number(match[1]),
  };
}
