"use client";

import { useSiteControl } from "@/components/useSiteControl";
import { PAUSE_SCOPE_TEXT } from "@/lib/siteControl";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Site-wide message from the owner. Plain text only, so it can never carry a link or code. */
export function SiteNotice() {
  const { tx } = useLocale();
  const { notice, pauseLaunch, pauseBuy } = useSiteControl();
  const paused = pauseLaunch && pauseBuy ? tx(en.SiteNotice.launchingAndBuyingArePaused) : pauseLaunch ? tx(en.SiteNotice.launchingIsPaused) : pauseBuy ? tx(en.SiteNotice.buyingIsPaused) : "";
  if (!notice && !paused) return null;
  return (
    <div role="status" data-testid="site-notice" className="border-b border-amber-400/40 bg-[#1b1608] px-4 py-2 text-sm text-ink">
      <div className="mx-auto max-w-6xl">
        {notice ? <p className="break-words font-medium">{notice}</p> : null}
        {paused ? (
          <p className={notice ? "mt-0.5 text-mute" : ""}>
            {paused} {tx(PAUSE_SCOPE_TEXT)}
          </p>
        ) : null}
      </div>
    </div>
  );
}
