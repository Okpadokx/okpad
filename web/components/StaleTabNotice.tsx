"use client";

import { useEffect, useState } from "react";
import { T } from "@/components/T";

const CHECK_MS = 5 * 60_000;

/**
 * Says so when OKPad moved to other contracts after this tab was opened. The transaction guard refuses
 * to send from such a tab anyway; this tells people before they fill anything in.
 */
export function StaleTabNotice() {
  const [old, setOld] = useState(false);

  useEffect(() => {
    // OKPad has never used a service worker, so one found here is not ours and could serve fake pages.
    navigator.serviceWorker
      ?.getRegistrations()
      .then((rows) => Promise.all(rows.map((row) => row.unregister())))
      .catch(() => undefined);

    let last = Date.now();
    const check = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < CHECK_MS) return;
      last = Date.now();
      const { siteVersionState } = await import("@/lib/siteVersion");
      if ((await siteVersionState()) === "old") setOld(true);
    };
    const run = () => void check().catch(() => undefined);
    const timer = setInterval(run, CHECK_MS);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);

  if (!old) return null;
  return (
    <div role="alert" data-testid="stale-tab" className="fixed inset-x-3 bottom-20 z-50 mx-auto flex max-w-md flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 text-sm text-ink md:bottom-6">
      <p className="min-w-0 flex-1"><T>OKPad was updated after you opened this page. Reload before you trade or launch.</T></p>
      <button type="button" className="tap rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover" onClick={() => window.location.reload()}>
        <T>Reload</T>
      </button>
    </div>
  );
}
