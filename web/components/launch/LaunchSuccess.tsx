"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { TokenAvatar } from "@/components/TokenAvatar";
import { APP_SITE_URL } from "@/lib/config";
import { shareOnXUrl } from "@/lib/launchForm";
import { linkButton, quietButton } from "./fields";
import type { LaunchedToken } from "./useLaunchForm";

export function LaunchSuccess({ result, explorer, onAgain }: { result: LaunchedToken; explorer: string; onAgain: () => void }) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const { address, hash, name, symbol, image } = result;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <section className="mx-auto max-w-xl rounded-2xl border border-line bg-card p-5 sm:p-8" data-testid="launch-success">
      <TokenAvatar symbol={symbol} address={address ?? undefined} image={image} size={88} />
      <h2 ref={heading} tabIndex={-1} className="mt-5 font-display text-2xl font-semibold tracking-tight text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta [overflow-wrap:anywhere] sm:text-3xl">
        {name} is live
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-mute">
        {address ? "Anyone can trade it now. Share the address below so people buy the right token." : "X Layer confirmed the launch. Your token will show up on Explore in a moment."}
      </p>

      {address ? (
        <>
          <div className="mt-5 rounded-lg border border-white/[0.12] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-mute">Token address</span>
              <CopyAddressButton address={address} label="Copy address" className={quietButton + " shrink-0"} />
            </div>
            <div className="mt-2 break-all font-mono text-sm text-ink" data-testid="launch-token-address">
              {address}
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <Link href={"/token/" + address} className="rounded-lg bg-cta px-4 py-2.5 text-center text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover">
              Open token page
            </Link>
            <a href={shareOnXUrl(name, symbol, APP_SITE_URL + "/token/" + address)} target="_blank" rel="noopener noreferrer" className={quietButton + " py-2.5 text-center"}>
              Share on X
            </a>
          </div>
        </>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2">
        <a href={explorer + "/tx/" + hash} target="_blank" rel="noopener noreferrer" className={linkButton}>
          View transaction
        </a>
        <button type="button" className={linkButton} onClick={onAgain}>
          Launch another token
        </button>
      </div>
    </section>
  );
}
