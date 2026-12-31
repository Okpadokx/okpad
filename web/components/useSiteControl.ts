"use client";

import { useSyncExternalStore } from "react";
import { NO_CONTROL, nextSiteStatus, parseSiteControl, type SiteControl, type SiteStatus } from "@/lib/siteControl";

const STORAGE_KEY = "okpad:site-control";
const POLL_MS = 30_000;

let current: SiteControl = NO_CONTROL;
let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
const listeners = new Set<() => void>();

function publish(next: SiteControl) {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  for (const listener of listeners) listener();
}

function remembered(): SiteControl | null {
  try {
    return parseSiteControl(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return null;
  }
}

async function poll() {
  if (running || document.visibilityState === "hidden") return;
  running = true;
  try {
    const response = await fetch("/api/site-status", { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) return;
    const raw = (await response.json()) as Partial<SiteStatus>;
    const control = parseSiteControl(raw);
    if (!control) return;
    const next = nextSiteStatus(current, { ...control, known: raw.known === true });
    publish(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The last known state stays.
  } finally {
    running = false;
  }
}

/** One timer for the whole page, however many parts of it use the hook. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    const before = remembered();
    if (before) publish(before);
    void poll();
    timer = setInterval(() => void poll(), POLL_MS);
    document.addEventListener("visibilitychange", poll);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", poll);
    }
  };
}

/**
 * The owner's site notice and pause switches. If the server cannot be reached, the last known state stays.
 * `pauseLaunch` and `pauseBuy` only turn buttons off on this website. Never use them for selling or claiming.
 */
export function useSiteControl(): SiteControl {
  return useSyncExternalStore(subscribe, () => current, () => NO_CONTROL);
}
