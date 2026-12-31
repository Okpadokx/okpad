"use client";

import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import type { ChainKey } from "@/lib/chains";
import { LAUNCHPAD_ADDRESS, OK_ADDRESS_ENABLED } from "@/lib/config";
import { sanitizeLaunchText } from "@/lib/metadata";
import { hasOkAddressEnding, predictTokenOffchain, readerFromClient } from "@/lib/okAddress";
import { OK_ADDRESS_CUSTOM_NOTE, OK_ADDRESS_FALLBACK_MESSAGE } from "@/lib/okAddressLaunch";
import { getPublicClient } from "@/lib/rpc";

export function OkAddressReview({
  chainKey,
  account,
  name,
  symbol,
  customSalt,
  userPicked,
  mining,
  fallback,
  active,
}: {
  chainKey: ChainKey;
  account: string | null;
  name: string;
  symbol: string;
  customSalt: string;
  userPicked: boolean;
  mining: boolean;
  fallback: boolean;
  active: boolean;
}) {
  const [address, setAddress] = useState("");

  useEffect(() => {
    if (!OK_ADDRESS_ENABLED || !active || !account || !customSalt) {
      setAddress("");
      return;
    }
    let cancelled = false;
    let cleanName = "";
    let cleanSymbol = "";
    try {
      cleanName = sanitizeLaunchText(name, 32);
      cleanSymbol = sanitizeLaunchText(symbol, 12);
    } catch {
      return;
    }
    (async () => {
      try {
        const client = getPublicClient(chainKey);
        const reader = readerFromClient(client, LAUNCHPAD_ADDRESS as Address);
        const predicted = await predictTokenOffchain(
          reader,
          account as Address,
          cleanName,
          cleanSymbol,
          customSalt as Hex,
        );
        if (!cancelled) setAddress(predicted.address);
      } catch {
        if (!cancelled) setAddress("");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, active, chainKey, customSalt, name, symbol]);

  if (!OK_ADDRESS_ENABLED) return null;

  const customMiss = Boolean(userPicked && address && !hasOkAddressEnding(address));

  return (
    <div className="mt-1" data-testid="ok-address-review">
      {mining ? (
        <p className="text-sm text-mute" role="status">
          Finding your OK address…
        </p>
      ) : null}
      {address ? (
        <dl>
          <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] py-2.5 text-sm">
            <dt className="shrink-0 text-mute">Token address</dt>
            <dd className="min-w-0 text-right font-mono text-[13px] text-ink [overflow-wrap:anywhere]" data-testid="ok-address-predicted">
              {address}
            </dd>
          </div>
        </dl>
      ) : null}
      {customMiss ? (
        <p className="mt-2 text-sm text-mute" data-testid="ok-address-custom-note">
          {OK_ADDRESS_CUSTOM_NOTE}
        </p>
      ) : null}
      {fallback ? <p className="mt-2 text-sm text-mute">{OK_ADDRESS_FALLBACK_MESSAGE}</p> : null}
      {!account && active ? <p className="text-sm text-mute">Connect a wallet to find the OK address.</p> : null}
    </div>
  );
}
