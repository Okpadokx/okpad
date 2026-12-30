"use client";

import { useEffect, useState } from "react";
import { formatGwei } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

type Reading = {
  chainId: number | null;
  blockNumber: bigint | null;
  gasPrice: bigint | null;
  okbUsd: number | null;
  ok: boolean;
};

const REFRESH_MS = 12_000;

async function rpcCall(chainKey: ChainKey, method: "eth_chainId" | "eth_blockNumber" | "eth_gasPrice"): Promise<bigint | null> {
  try {
    const response = await fetch(`/api/rpc?chain=${chainKey}`, {
      method: en.ArtworkField.post,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { result?: unknown };
    if (typeof payload.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(payload.result)) return null;
    return BigInt(payload.result);
  } catch {
    return null;
  }
}

async function readOkbUsd(chainKey: ChainKey): Promise<number | null> {
  try {
    const response = await fetch(`/api/snapshot?chain=${chainKey}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return null;
    const payload = (await response.json()) as { quoteUsdPrices?: Record<string, string> };
    const raw = Number(payload.quoteUsdPrices?.OKB);
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  } catch {
    return null;
  }
}

function formatGweiLabel(gasPrice: bigint | null): string {
  if (gasPrice === null) return "Gas n/a";
  const gwei = Number(formatGwei(gasPrice));
  if (!Number.isFinite(gwei)) return "Gas n/a";
  const text = gwei >= 1 ? gwei.toFixed(2) : gwei.toFixed(gwei >= 0.01 ? 2 : 4);
  return `${text} Gwei`;
}

/** Compact monochrome network strip: X Layer 196 · Block #… · 0.02 Gwei · OKB $…. Plain text, no status dots. */
export function NetworkTelemetry({ className }: { className?: string }) {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const chainKey = wallet.chainKey;
  const chain = CHAINS[chainKey];
  const [reading, setReading] = useState<Reading>({ chainId: null, blockNumber: null, gasPrice: null, okbUsd: null, ok: false });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [chainId, blockNumber, gasPrice, okbUsd] = await Promise.all([
        rpcCall(chainKey, "eth_chainId"),
        rpcCall(chainKey, "eth_blockNumber"),
        rpcCall(chainKey, "eth_gasPrice"),
        readOkbUsd(chainKey),
      ]);
      if (cancelled) return;
      setReading((prev) => ({
        chainId: chainId === null ? prev.chainId : Number(chainId),
        blockNumber: blockNumber ?? prev.blockNumber,
        gasPrice: gasPrice ?? prev.gasPrice,
        okbUsd: okbUsd ?? prev.okbUsd,
        ok: chainId !== null || blockNumber !== null,
      }));
    }
    setReading({ chainId: null, blockNumber: null, gasPrice: null, okbUsd: null, ok: false });
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [chainKey]);

  const network = chainKey === "mainnet" ? tx(en.NetworkTelemetry.xLayer) : tx(en.NetworkTelemetry.xLayerTestnet);
  const id = reading.chainId ?? chain.id;
  const block = reading.blockNumber !== null ? `Block #${reading.blockNumber.toLocaleString("en-US")}` : tx(en.NetworkTelemetry.blockNA);
  const okb = reading.okbUsd !== null ? `OKB $${reading.okbUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : tx(en.NetworkTelemetry.okbNA);

  return (
    <div
      className={`tabular flex min-w-0 items-center gap-x-2 overflow-x-auto whitespace-nowrap text-[11px] text-mute [scrollbar-width:none] ${className ?? ""}`}
      aria-label={tx(en.NetworkTelemetry.networkTelemetry)}
      data-testid="network-telemetry"
    >
      <span className="text-ink">
        {network} {id}
      </span>
      <span aria-hidden="true">·</span>
      <span>{block}</span>
      <span aria-hidden="true">·</span>
      <span>{tx(formatGweiLabel(reading.gasPrice))}</span>
      <span aria-hidden="true">·</span>
      <span>{okb}</span>
      {!reading.ok && reading.blockNumber === null ? (
        <>
          <span aria-hidden="true">·</span>
          <span><T k="NetworkTelemetry.rpcUnavailable" /></span>
        </>
      ) : null}
    </div>
  );
}
