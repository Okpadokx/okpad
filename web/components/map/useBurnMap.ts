"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readTiles, type MapPayload } from "@/lib/burnMap";

const POLL_MS = 10_000;
const OLD_S = 45;

type Answer = (MapPayload | { version: string; now: number; readAt: number; unchanged: true }) & { age: number };

/** The map, read again every few seconds while the page is open. A failed read keeps the last one on screen. */
export function useBurnMap(initial: MapPayload | null) {
  const [payload, setPayload] = useState(initial);
  /** Seconds since X Layer was last read, when that is long enough to say so. */
  const [stale, setStale] = useState(0);
  const [failed, setFailed] = useState(false);
  const known = useRef(initial);
  /** X Layer's clock minus this device's. The answer that travelled least is the most exact one. */
  const offset = useRef<number | null>(null);
  const running = useRef(false);
  const failures = useRef(0);
  const goodAt = useRef(0);

  const refresh = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const version = known.current?.version;
      const response = await fetch("/api/map" + (version ? `?v=${version}` : ""), { signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error("Map unavailable");
      const answer = (await response.json()) as Answer;
      const skew = answer.now + answer.age - Date.now() / 1000;
      offset.current = offset.current === null ? skew : Math.max(offset.current, skew);
      failures.current = 0;
      goodAt.current = Date.now();
      setFailed(false);
      setStale(answer.age > OLD_S ? answer.age : 0);
      if ("unchanged" in answer) return;
      known.current = answer;
      setPayload(answer);
    } catch {
      failures.current += 1;
      if (!known.current) setFailed(true);
      else if (failures.current >= 3) setStale(Math.max(OLD_S, Math.round((Date.now() - goodAt.current) / 1000)));
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    goodAt.current = Date.now();
    void refresh();
    const poll = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);

  // Until the browser has asked once, time stands where the server read it, so both draw the same page.
  const clock = useCallback(() => (offset.current === null ? (known.current?.now ?? 0) : Date.now() / 1000 + offset.current), []);
  const tiles = useMemo(() => readTiles(payload?.tiles ?? []), [payload]);
  return { payload, tiles, stale, failed, clock, refresh };
}
