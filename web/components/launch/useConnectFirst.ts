"use client";

import { useEffect, useRef } from "react";
import type { ActionNote } from "@/components/ActionFeedback";

export const CONNECT_FIRST = "Connect a wallet to launch your token. What you filled in stays here, and nothing is sent until you press Launch token.";
export const CONNECTED_NOW = "Your wallet is connected. Check the details, then press Launch token.";

/**
 * Asks a visitor without a wallet to connect one, and says what to do next once it is there. Connecting
 * never sends the launch by itself.
 */
export function useConnectFirst({ connected, openLogin, setNote }: { connected: boolean; openLogin: () => void; setNote: (note: ActionNote) => void }): () => void {
  const asked = useRef(false);
  useEffect(() => {
    if (!connected || !asked.current) return;
    asked.current = false;
    setNote({ tone: "info", message: CONNECTED_NOW });
  }, [connected, setNote]);
  return () => {
    asked.current = true;
    setNote({ tone: "info", message: CONNECT_FIRST });
    openLogin();
  };
}
