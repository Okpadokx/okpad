"use client";

import type { Hex } from "viem";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export type TradeFeedback = {
  tone: "info" | "success" | "error";
  message: string;
  /** Second line: what the wallet is about to be asked. */
  detail?: string;
  txHash?: Hex;
  needsWalletInstall?: boolean;
};

const install = "tap inline-flex items-center rounded-lg border border-line px-3 text-xs font-medium text-ink hover:border-white/25";

/** What just happened with a trade, right under its button. */
export function TradeFeedbackBanner({ feedback, explorer }: { feedback: TradeFeedback | null; explorer: string }) {
  const { tx } = useLocale();
  if (!feedback) return null;
  const tone = feedback.tone === "error" ? "text-sell" : feedback.tone === "success" ? "text-emerald" : "text-ink";
  return (
    <div
      data-testid="trade-feedback"
      data-tone={feedback.tone}
      role={feedback.tone === "error" ? "alert" : "status"}
      className={`mt-3 text-sm leading-relaxed ${tone}`}
    >
      <p>{tx(feedback.message)}</p>
      {feedback.detail ? (
        <p className="mt-1 text-[13px] text-mute" data-testid="signing-summary">
          {tx(feedback.detail)}
        </p>
      ) : null}
      {feedback.txHash ? (
        <a
          href={`${explorer}/tx/${feedback.txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-block text-cobalt underline underline-offset-4"
        ><T k="TradeFeedbackBanner.seeTheTransaction" /></a>
      ) : null}
      {feedback.needsWalletInstall ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <a href="https://www.okx.com/download" target="_blank" rel="noopener noreferrer" className={install}><T k="TradeFeedbackBanner.getOkxWallet" /></a>
          <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" className={install}><T k="TradeFeedbackBanner.getMetamask" /></a>
        </div>
      ) : null}
    </div>
  );
}
