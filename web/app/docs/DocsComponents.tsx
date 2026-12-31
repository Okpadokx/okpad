"use client";

import { useEffect, useState, type ReactNode } from "react";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export type TocItem = {
  id: string;
  label: string;
  group: "guide" | "reference";
};

export type VerifiedContract = {
  name: string;
  role: string;
  address: string;
};

export function CopyButton({
  value,
  label = "Copy",
  ariaLabel,
  compact = false,
}: {
  value: string;
  label?: string;
  ariaLabel?: string;
  compact?: boolean;
}) {
  const { tx } = useLocale();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok && typeof document !== "undefined") {
      try {
        const el = document.createElement("textarea");
        el.value = value;
        el.setAttribute("readonly", "");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand("copy");
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel ? tx(ariaLabel) : tx("Copy " + label)}
      data-copy-btn="true"
      className={[
        "inline-flex shrink-0 items-center justify-center rounded-sm py-1 text-xs font-medium transition-colors",
        "underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta",
        compact ? "px-0.5" : "px-1",
        copied
          ? "text-ink decoration-white/60"
          : "text-mute decoration-white/20 hover:text-ink hover:decoration-white/60",
      ].join(" ")}
    >
      {copied ? tx(en.docs_DocsComponents.copied) : tx(label)}
    </button>
  );
}

export function CodeBlock({
  title,
  language,
  code,
}: {
  title: string;
  language?: string;
  code: string;
}) {
  const { tx } = useLocale();
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-medium text-ink">{tx(title)}</span>
          {language ? <span className="font-mono text-[11px] text-mute">{language}</span> : null}
        </div>
        <CopyButton value={code} label={tx(en.docs_DocsComponents.copy)} ariaLabel={"Copy " + title} compact />
      </div>
      {/* Focusable, so long lines can be scrolled with the keyboard. */}
      <pre tabIndex={0} role="region" aria-label={title} className="max-w-full overflow-x-auto p-3.5 text-xs [&_code]:[font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace] leading-relaxed text-ink/95">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function SectionCard({
  id,
  title,
  subtitle,
  children,
}: {
  id: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { tx } = useLocale();
  return (
    <section
      id={id}
      className="scroll-mt-24 border-t border-white/[0.06] py-9 first:border-t-0 first:pt-0 last:pb-4 sm:py-10 lg:scroll-mt-28"
    >
      <div className="mb-5">
        <h2 className="font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
          {tx(title)}
        </h2>
        {subtitle ? (
          <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-mute">{tx(subtitle)}</p>
        ) : null}
      </div>
      <div className="space-y-5 text-[15px] leading-7 text-ink/90">{children}</div>
    </section>
  );
}

/** Two-column list: a short term and what it means. */
export function Facts({ rows }: { rows: { term: ReactNode; children: ReactNode }[] }) {
  const { tx } = useLocale();
  return (
    <dl className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
      {rows.map((row, i) => (
        <div key={i} className="grid gap-x-6 gap-y-0.5 py-3.5 sm:grid-cols-[11rem_minmax(0,1fr)]">
          <dt className="font-medium text-ink">{typeof row.term === "string" ? tx(row.term) : row.term}</dt>
          <dd className="text-mute">{typeof row.children === "string" ? tx(row.children) : row.children}</dd>
        </div>
      ))}
    </dl>
  );
}

const explorerLink =
  "inline-flex items-center whitespace-nowrap text-xs text-mute underline decoration-white/20 underline-offset-4 transition-colors hover:text-ink hover:decoration-white/60";

export function ContractDirectoryTable({ contracts }: { contracts: VerifiedContract[] }) {
  const { tx } = useLocale();
  return (
    <div>
      <div className="hidden border-y border-white/[0.08] md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-white/[0.08] text-xs text-mute">
              <th className="w-[38%] py-3 pr-4 font-medium"><T k="docs_DocsComponents.contract" /></th>
              <th className="py-3 pl-4 font-medium">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-1">
                  <span><T k="docs_DocsComponents.addressOnXLayer" /></span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {contracts.map((c) => (
              <tr key={c.name} className="align-top">
                <td className="py-4 pr-4">
                  <div className="text-sm font-medium text-ink">{c.name}</div>
                  <div className="mt-1 text-xs leading-relaxed text-mute">{tx(c.role)}</div>
                </td>
                <td className="py-4 pl-4">
                  <code className="tabular block break-all text-xs leading-5 text-ink">
                    {c.address}
                  </code>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <CopyButton
                      value={c.address}
                      label={tx(en.docs_DocsComponents.copy)}
                      ariaLabel={"Copy " + c.name + " address"}
                      compact
                    />
                    <a
                      href={"https://www.oklink.com/xlayer/address/" + c.address}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={explorerLink}
                    ><T k="docs_DocsComponents.oklink" /></a>
                    <a
                      href={"https://repo.sourcify.dev/196/" + c.address}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={explorerLink}
                    ><T k="docs_DocsComponents.sourceCode" /></a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="divide-y divide-white/[0.06] border-y border-white/[0.08] md:hidden">
        {contracts.map((c) => (
          <div key={c.name} className="py-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">{c.name}</div>
                <div className="mt-0.5 text-xs leading-relaxed text-mute">{tx(c.role)}</div>
              </div>
              <CopyButton
                value={c.address}
                label={tx(en.docs_DocsComponents.copy)}
                ariaLabel={"Copy " + c.name + " address"}
                compact
              />
            </div>
            <code className="tabular mt-2 block break-all text-xs text-ink">{c.address}</code>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              <a
                href={"https://www.oklink.com/xlayer/address/" + c.address}
                target="_blank"
                rel="noopener noreferrer"
                className={explorerLink}
              ><T k="docs_DocsComponents.oklink" /></a>
              <a
                href={"https://repo.sourcify.dev/196/" + c.address}
                target="_blank"
                rel="noopener noreferrer"
                className={explorerLink}
              ><T k="docs_DocsComponents.sourceCode" /></a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AddressTile({
  label,
  value,
  href,
}: {
  label: string;
  value: string;
  href?: string;
}) {
  const { tx } = useLocale();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 [&:not(:last-child)]:border-b [&:not(:last-child)]:border-white/[0.06]">
      <div className="grid min-w-0 gap-0.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-baseline sm:gap-3">
        <div className="text-sm text-mute [overflow-wrap:anywhere]">{tx(label)}</div>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="tabular block break-all text-xs text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60"
          >
            {value}
          </a>
        ) : (
          <div className="tabular break-all text-xs text-ink">{value}</div>
        )}
      </div>
      <CopyButton value={value} label={tx(en.docs_DocsComponents.copy)} ariaLabel={"Copy " + label} compact />
    </div>
  );
}

export function MobileToc({ items }: { items: TocItem[] }) {
  const { tx } = useLocale();
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-white/[0.06] lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="mobile-docs-toc"
        className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm font-medium text-ink"
      >
        <span className="flex items-center gap-2">
          <span className="text-sm font-medium text-ink"><T k="docs_DocsComponents.onThisPage" /></span>
          <span className="text-xs text-mute"><T k="docs_DocsComponents.sections" vars={{ v0: items.length }} /></span>
        </span>
        <span className="text-xs text-mute">
          {open ? tx(en.OwnerModerationPanel.hide) : tx(en.docs_DocsComponents.show)}
        </span>
      </button>
      {open ? (
        <nav
          id="mobile-docs-toc"
          aria-label={tx(en.docs_DocsComponents.mobileDocumentationTableOfContents)}
          className="grid grid-cols-1 gap-1 border-t border-white/[0.06] py-3 sm:grid-cols-2"
        >
          {items.map((item) => (
            <a
              key={item.id}
              href={"#" + item.id}
              onClick={() => setOpen(false)}
              className="py-2 text-sm text-mute transition-colors hover:text-ink"
            >
              {tx(item.label)}
            </a>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

export function DesktopToc({
  items,
  xUrl,
  xHandle,
  githubUrl,
}: {
  items: TocItem[];
  xUrl: string;
  xHandle: string;
  githubUrl: string;
}) {
  const { tx } = useLocale();
  const [activeId, setActiveId] = useState<string>(items[0]?.id || "");

  useEffect(() => {
    if (typeof window === "undefined" || !("IntersectionObserver" in window)) return;
    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => Boolean(el));

    if (!elements.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-96px 0px -65% 0px", threshold: 0.05 },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  const traderItems = items.filter((item) => item.group === "guide");
  const protocolItems = items.filter((item) => item.group === "reference");

  return (
    <aside className="hidden min-w-0 lg:sticky lg:top-28 lg:block lg:self-start">
      <div className="mb-4 text-sm font-semibold text-ink"><T k="docs_DocsComponents.onThisPage" /></div>

      <nav aria-label={tx(en.docs_DocsComponents.documentationTableOfContents)} className="space-y-4">
        <div>
          <div className="mb-2 text-xs font-medium text-ink"><T k="docs_DocsComponents.guide" /></div>
          <ul className="space-y-0.5 border-l border-white/[0.08]">
            {traderItems.map((item) => {
              const active = activeId === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={"#" + item.id}
                    onClick={() => setActiveId(item.id)}
                    className={[
                      "-ml-px block border-l py-1.5 pl-3 text-sm transition-colors",
                      active
                        ? "border-ink font-medium text-ink"
                        : "border-transparent text-mute hover:text-ink",
                    ].join(" ")}
                  >
                    {tx(item.label)}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <div className="mb-2 text-xs font-medium text-ink"><T k="docs_DocsComponents.reference" /></div>
          <ul className="space-y-0.5 border-l border-white/[0.08]">
            {protocolItems.map((item) => {
              const active = activeId === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={"#" + item.id}
                    onClick={() => setActiveId(item.id)}
                    className={[
                      "-ml-px block border-l py-1.5 pl-3 text-sm transition-colors",
                      active
                        ? "border-ink font-medium text-ink"
                        : "border-transparent text-mute hover:text-ink",
                    ].join(" ")}
                  >
                    {tx(item.label)}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      <div className="mt-6 border-t border-white/[0.06] pt-5">
        <div className="mb-2 text-xs font-medium text-ink"><T k="docs_DocsComponents.resources" /></div>
        <div className="flex flex-col gap-1.5 text-xs">
          <a
            href={xUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mute transition-colors hover:text-ink"
          >
            X ({xHandle}) &#8599;
          </a>
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mute transition-colors hover:text-ink"
          ><T k="docs_DocsComponents.githubRepository" /></a>
        </div>
      </div>
    </aside>
  );
}
