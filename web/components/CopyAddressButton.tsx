"use client";

import { pillAddr } from "@/lib/format";
import { copyText, useToast } from "@/components/ToastProvider";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/**
 * One-click copy for a token contract address, pool address, or any 0x value.
 * Confirms with a monochrome toast: "Copied 0x7831…2E3F".
 */
export function CopyAddressButton({
  address,
  label,
  prefix,
  className,
  title,
  showAddress = false,
}: {
  address: string;
  /** Button text. Defaults to "Copy". */
  label?: string;
  /** Toast prefix, e.g. "Pool" -> "Pool copied 0x…". */
  prefix?: string;
  className?: string;
  title?: string;
  /** Render the shortened address inside the button (clicking the address copies it). */
  showAddress?: boolean;
}) {
  const { tx } = useLocale();
  const { toast } = useToast();
  const short = pillAddr(address);

  async function copy(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const ok = await copyText(address);
    if (!ok) {
      toast(tx(en.runtime.copyFailedSelectTheAddressAnd));
      return;
    }
    toast(prefix ? tx(en.runtime.copied.replace("{v0}", prefix).replace("{v1}", short)) : tx(en.runtime.copiedAddress.replace("{v0}", short)));
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={title ?? tx(en.runtime.copyAddressTitle.replace("{v0}", address))}
      aria-label={prefix ? tx(en.runtime.copyAddress2.replace("{v0}", prefix.toLowerCase() + " ").replace("{v1}", address)) : tx(en.runtime.copyAddress3.replace("{v0}", address))}
      data-testid="copy-address"
      className={
        className ??
        "inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-xs text-mute transition-colors hover:border-hairline hover:text-ink"
      }
    >
      {showAddress ? <span className="tabular">{short}</span> : null}
      <span>{label ?? tx(en.docs_DocsComponents.copy)}</span>
    </button>
  );
}
