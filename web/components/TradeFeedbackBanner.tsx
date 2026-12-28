"use client";

import type { Hex } from "viem";
import { shortAddr } from "@/lib/format";

export type TradeFeedback = {
  tone: "info" | "success" | "error";
  message: string;
  txHash?: Hex;
  needsWalletInstall?: boolean;
};

export function TradeFeedbackBanner({
  feedback,
  explorer,
}: {
  feedback: TradeFeedback | null;
  explorer: string;
}) {
  if (!feedback) return null;

  const toneClass =
    feedback.tone === "error"
      ? "border-sell/50 bg-sell/10 text-sell"
      : feedback.tone === "success"
        ? "border-emerald/50 bg-emerald/10 text-emerald"
        : "border-line bg-raised text-ink";

  return (
    <div
      data-testid="trade-feedback"
      role={feedback.tone === "error" ? "alert" : "status"}
      aria-live="polite"
      className={`mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed ${toneClass}`}
    >
      <p>{feedback.message}</p>
      {feedback.txHash ? (
        <a
          href={`${explorer}/tx/${feedback.txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-block font-medium text-cobalt underline-offset-2 hover:underline"
        >
          View transaction {shortAddr(feedback.txHash)} on OKX Explorer
        </a>
      ) : null}
      {feedback.needsWalletInstall ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          <a
            href="https://www.okx.com/download"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded border border-line bg-card px-2 py-0.5 text-[11px] font-medium text-ink hover:border-hairline"
          >
            Install OKX Wallet
          </a>
          <a
            href="https://metamask.io/download/"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded border border-line bg-card px-2 py-0.5 text-[11px] font-medium text-ink hover:border-hairline"
          >
            Install MetaMask
          </a>
        </div>
      ) : null}
    </div>
  );
}
