"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { useWalletSession } from "@/components/WalletSession";
import { readPendingTrade } from "@/lib/pendingTrade";
import { needsTradeForm, QUICK_BUY_OFF, readQuickBuy, saveQuickBuy, type QuickBuySettings } from "@/lib/quickBuy";
import type { TokenRow } from "@/lib/rpc";

export type QuickBuyRequest = { id: number; token: TokenRow; okb: string; slippage: string };

/** The saved quick buy settings and the one buy that is open. `onForm` opens the normal trade form. */
export function useQuickBuy(onForm: (token: TokenRow) => void) {
  const session = useWalletSession();
  const { toast } = useToast();
  const [settings, setSettings] = useState<QuickBuySettings>(QUICK_BUY_OFF);
  const [request, setRequest] = useState<QuickBuyRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const count = useRef(0);
  const pressed = useRef<HTMLElement | null>(null);
  useEffect(() => setSettings(readQuickBuy()), []);

  const change = useCallback((next: QuickBuySettings) => {
    setSettings(next);
    saveQuickBuy(next);
  }, []);

  function buy(token: TokenRow) {
    if (busy) return;
    if (needsTradeForm(token)) return onForm(token);
    if (!session.account) {
      toast("Connect a wallet, then press Buy again.");
      return session.openLogin();
    }
    // An earlier trade of this coin is not confirmed yet. The form shows it and waits for it.
    if (readPendingTrade(session.account, token.address)) return onForm(token);
    pressed.current = document.activeElement as HTMLElement | null;
    count.current += 1;
    setBusy(true);
    setRequest({ id: count.current, token, okb: settings.okb, slippage: settings.slippage });
  }

  function close() {
    setRequest(null);
    setBusy(false);
    pressed.current?.focus?.();
  }

  return { settings, change, request, busy, setBusy, buy, close };
}
