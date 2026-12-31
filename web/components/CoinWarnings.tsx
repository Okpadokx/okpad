"use client";

import { useEffect, useState } from "react";
import { coinWarningsEnabled } from "@/lib/coinWarningsFlag";
import type { CoinWarning } from "@/lib/coinWarnings";

type Payload = { warnings?: CoinWarning[]; okpadNote?: string | null };

const cache = new Map<string, Payload>();

function useCoinWarnings(address: string): Payload | null {
  const [data, setData] = useState<Payload | null>(() => cache.get(address.toLowerCase()) ?? null);
  useEffect(() => {
    if (!coinWarningsEnabled() || !address) return;
    const key = address.toLowerCase();
    const known = cache.get(key);
    if (known) {
      setData(known);
      return;
    }
    let cancelled = false;
    fetch("/api/token/" + key + "/warnings")
      .then((res) => (res.ok ? (res.json() as Promise<Payload>) : null))
      .then((payload) => {
        if (!payload || cancelled) return;
        cache.set(key, payload);
        setData(payload);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [address]);
  return data;
}

/** Plain sentences on a coin page. Nothing is shown when every read is clean. */
export function CoinWarnings({ address }: { address: string }) {
  const data = useCoinWarnings(address);
  if (!coinWarningsEnabled() || !data) return null;
  const warnings = data.warnings ?? [];
  if (warnings.length === 0 && !data.okpadNote) return null;
  return (
    <div className="text-sm leading-relaxed text-ink" data-testid="coin-warnings">
      {warnings.map((warning) => (
        <p key={warning.kind + warning.text}>{warning.text}</p>
      ))}
      {data.okpadNote ? <p className="text-mute">{data.okpadNote}</p> : null}
    </div>
  );
}

/** One plain line under a launch in the list. */
export function CoinWarningLine({ address }: { address: string }) {
  const data = useCoinWarnings(address);
  const first = data?.warnings?.[0];
  if (!coinWarningsEnabled() || !first) return null;
  return (
    <span className="mt-1 block text-xs leading-snug text-ink" data-testid="coin-warning-line">
      {first.text}
    </span>
  );
}
