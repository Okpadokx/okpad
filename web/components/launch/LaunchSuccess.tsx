"use client";

import { useEffect, useRef } from "react";
import Link from "@/components/LocaleLink";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { TokenAvatar } from "@/components/TokenAvatar";
import { APP_SITE_URL } from "@/lib/config";
import { shareOnXUrl } from "@/lib/launchForm";
import { linkButton, quietButton } from "./fields";
import type { LaunchedToken } from "./useLaunchForm";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function LaunchSuccess({ result, explorer, onAgain }: { result: LaunchedToken; explorer: string; onAgain: () => void }) {
  const { tx } = useLocale();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const { address, hash, name, symbol, image } = result;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <section className="mx-auto max-w-xl rounded-2xl border border-line bg-card p-5 sm:p-8" data-testid="launch-success">
      <TokenAvatar symbol={symbol} address={address ?? undefined} image={image} size={88} />
      <h2 ref={heading} tabIndex={-1} className="mt-5 font-display text-2xl font-semibold tracking-tight text-white outline-none [overflow-wrap:anywhere] sm:text-3xl"><T k="launch_LaunchSuccess.isLive" vars={{ v0: name }} /></h2>
      <p className="mt-2 text-sm leading-relaxed text-mute">
        {address ? tx(en.launch_LaunchSuccess.anyoneCanTradeItNow) : tx(en.launch_LaunchSuccess.xLayerConfirmedTheLaunch)}
      </p>

      {address ? (
        <>
          <div className="mt-5 rounded-lg border border-white/[0.12] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-mute"><T k="launch_LaunchSuccess.tokenAddress" /></span>
              <CopyAddressButton address={address} label={tx(en.WalletControls.copyAddress)} className={quietButton + " shrink-0"} />
            </div>
            <div className="mt-2 break-all font-mono text-sm text-ink" data-testid="launch-token-address">
              {address}
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <Link href={"/token/" + address} className="rounded-lg bg-cta px-4 py-2.5 text-center text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover"><T k="launch_LaunchSuccess.openTokenPage" /></Link>
            <a href={shareOnXUrl(name, symbol, APP_SITE_URL + "/token/" + address)} target="_blank" rel="noopener noreferrer" className={quietButton + " py-2.5 text-center"}><T k="launch_LaunchSuccess.shareOnX" /></a>
          </div>
        </>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2">
        <a href={explorer + "/tx/" + hash} target="_blank" rel="noopener noreferrer" className={linkButton}><T k="launch_LaunchSuccess.viewTransaction" /></a>
        <button type="button" className={linkButton} onClick={onAgain}><T k="launch_LaunchSuccess.launchAnotherToken" /></button>
      </div>
    </section>
  );
}
