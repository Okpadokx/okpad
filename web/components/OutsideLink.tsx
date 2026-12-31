"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { APP_NAME } from "@/lib/config";
import { linkHost } from "@/lib/outsideLink";
import { T } from "@/components/T";

/** A link a token's creator wrote. It shows the real address and asks once before leaving OKPad. */
export function OutsideLink({ href, className }: { href: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const host = linkHost(href);
  if (!host) return null;
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="outside-link">
        {host}
      </button>
      {open ? <LeaveDialog href={href} host={host} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function LeaveDialog({ href, host, onClose }: { href: string; host: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const action = "tap inline-flex flex-1 items-center justify-center rounded-lg px-4 text-center text-sm font-semibold";
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="leave-heading"
      data-testid="leave-dialog"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-line bg-card p-0 text-ink backdrop:bg-black/60"
    >
      <div className="p-5">
        <h2 id="leave-heading" className="font-display text-base font-semibold"><T k="OutsideLink.thisSiteIsNotRun" vars={{ v0: APP_NAME }} /></h2>
        <p className="mt-2 text-sm leading-relaxed text-mute"><T k="OutsideLink.theTokenSCreatorAdded" vars={{ v0: host }} parts={{ t0: <span className="break-all font-medium text-ink">{host}</span> }} /></p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" autoFocus onClick={onClose} className={action + " bg-cta text-cta-ink hover:bg-cta-hover"}><T k="OutsideLink.stayOn" vars={{ v0: APP_NAME }} /></button>
          <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" onClick={onClose} className={action + " border border-line text-ink hover:border-white/25"} data-testid="leave-go"><T k="OutsideLink.openTheSite" /></a>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
