"use client";

import { useEffect, useRef, useState } from "react";
import type { TradeFeedback } from "@/components/TradeFeedbackBanner";
import { useSiteControl } from "@/components/useSiteControl";
import { useWalletSession } from "@/components/WalletSession";
import { BURN_MAP_EXAMPLE } from "@/lib/burnMapConfig";
import { chestErrorMessage, executeChest, type ChestAction } from "@/lib/chestActions";
import { READ_TIMEOUT_MS, SENT_NOT_CONFIRMED_MESSAGE, withTimeout } from "@/lib/formErrors";
import { getPublicClient } from "@/lib/rpc";
import { pauseReason } from "@/lib/siteControl";
import { balanceProblem, type TradeStage } from "@/lib/tradeChecks";
import { ensureSelectedChain, hasInjectedWallet, readChainId } from "@/lib/wallet";

const SLOW_MS = 30_000;
export type ChestDone = { chest: bigint | null; burned: bigint | null };

/** One war chest transaction at a time: connect, check, sign, wait, and say in plain words how it went. */
export function useChestAction({ kind, symbol, onDone }: { kind: ChestAction["kind"]; symbol?: string; onDone: (action: ChestAction, done: ChestDone) => void }) {
  const session = useWalletSession();
  const paused = pauseReason(useSiteControl(), "buy");
  const [stage, setStage] = useState<TradeStage | null>(null);
  const [slow, setSlow] = useState(false);
  const [feedback, setFeedback] = useState<TradeFeedback | null>(null);
  const [okb, setOkb] = useState<bigint | null>(null);
  const round = useRef(0);
  const busy = useRef(false);
  const { account } = session;

  useEffect(() => {
    setSlow(false);
    if (!stage || stage === "check") return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [stage]);

  useEffect(() => {
    setOkb(null);
    if (!account) return;
    let gone = false;
    getPublicClient("mainnet")
      .getBalance({ address: account })
      .then((value) => !gone && setOkb(value))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [account]);

  useEffect(() => {
    if (account) setFeedback((now) => (now?.tone === "info" && !busy.current ? null : now));
  }, [account]);

  const fail = (message: string, txHash?: `0x${string}`) => setFeedback({ tone: "error", message, txHash });

  /** Frees the button. A request still open in the wallet can go through later, so the message says so. */
  function stopWaiting() {
    const sent = stage === "sent";
    round.current += 1;
    busy.current = false;
    setStage(null);
    setFeedback((now) => ({
      tone: "info",
      message: sent ? SENT_NOT_CONFIRMED_MESSAGE : "Stopped waiting. If the request is still open in your wallet, reject it there before you try again, or both could go through.",
      txHash: sent ? now?.txHash : undefined,
    }));
  }

  /** `prepare` runs once a wallet is there. It returns what to send, or one sentence that says why not. */
  async function run(prepare: () => ChestAction | string | Promise<ChestAction | string>, success: (done: ChestDone) => string) {
    if (busy.current) return;
    if (BURN_MAP_EXAMPLE) return fail("This is example data, so nothing can be sent here.");
    const { walletClient, provider } = session;
    if (!walletClient || !account || !provider) {
      setFeedback(
        session.authMode === "injected" && !hasInjectedWallet(session.detected)
          ? { tone: "error", message: "No wallet found in this browser. Install OKX Wallet or MetaMask, then reload this page.", needsWalletInstall: true }
          : { tone: "info", message: "Connect a wallet to continue. What you entered stays here." },
      );
      return session.openLogin();
    }
    const id = ++round.current;
    const live = () => round.current === id;
    let at: TradeStage = "check";
    let sentHash: `0x${string}` | undefined;
    const go = (next: TradeStage, message: string, txHash?: `0x${string}`, detail?: string) => {
      at = next;
      if (txHash) sentHash = txHash;
      if (!live()) return;
      setStage(next);
      setFeedback({ tone: "info", message, txHash, detail });
    };
    busy.current = true;
    try {
      go("check", "Checking…");
      const action = await prepare();
      if (!live()) return;
      if (typeof action === "string") return fail(action);
      // Taking OKB out and replacing a key stay possible while buying is paused.
      if (paused && kind !== "withdraw" && kind !== "commander") return fail(paused);
      if ((await withTimeout(readChainId(provider), READ_TIMEOUT_MS).catch(() => null)) !== 196) {
        go("switch", "Switch to X Layer in your wallet.");
        await ensureSelectedChain(provider, "mainnet");
        go("check", "Checking…");
      }
      const held = await withTimeout(getPublicClient("mainnet").getBalance({ address: account }), READ_TIMEOUT_MS).catch(() => null);
      if (!live()) return;
      setOkb(held);
      const value = "value" in action ? action.value : 0n;
      const short = balanceProblem({ side: "buy", value, native: true, wallet: { okb: held, quote: null, token: null }, symbol: symbol ?? "", quoteSymbol: "OKB", quoteDecimals: 18 });
      if (short) return fail(short);
      const done = await executeChest({ walletClient, account, action, onStep: (step) => go(step.stage, step.message, step.txHash, step.detail) });
      if (live() || !busy.current) setFeedback({ tone: "success", message: success(done), txHash: done.hash });
      void session.refreshBalance();
      onDone(action, done);
    } catch (err) {
      if (live()) fail(chestErrorMessage(err, { kind, stage: at, symbol }), sentHash);
    } finally {
      if (live()) {
        busy.current = false;
        setStage(null);
      }
    }
  }

  const connected = Boolean(account);
  /** Words on the button while something is going on, or `idle`. */
  const label = (idle: string) =>
    stage ? (stage === "check" ? "Checking…" : stage === "sent" ? "Waiting for X Layer…" : "Open your wallet to continue…") : session.loginPending ? "Opening sign-in…" : connected ? idle : "Connect wallet";
  return {
    session, account, connected, stage, slow, stopWaiting, feedback, okb, run, label, fail,
    clear: () => setFeedback((now) => (now?.tone === "error" ? null : now)),
    disabled: Boolean(stage) || session.loginPending,
  };
}
