"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ShieldIcon } from "@/components/BrandMark";

export type TocItem = {
  id: string;
  label: string;
  group: "trader" | "protocol";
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
      aria-label={ariaLabel || "Copy " + label}
      data-copy-btn="true"
      className={[
        "inline-flex shrink-0 items-center justify-center rounded-lg border font-medium transition-colors",
        compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs",
        copied
          ? "border-emerald/60 bg-emerald/15 text-emerald"
          : "border-line bg-raised text-ink hover:border-emerald/40 hover:text-emerald",
      ].join(" ")}
    >
      {copied ? "Copied!" : label}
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
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-[#080B10]">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/70 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-xs font-medium text-ink">{title}</span>
          {language ? (
            <span className="rounded border border-line bg-card px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-mute">
              {language}
            </span>
          ) : null}
        </div>
        <CopyButton value={code} label="Copy" ariaLabel={"Copy " + title} compact />
      </div>
      <pre className="max-w-full overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-ink/95">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function SectionCard({
  id,
  eyebrow,
  title,
  subtitle,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="panel scroll-mt-24 rounded-2xl p-5 sm:p-7">
      <div className="mb-4 border-b border-line pb-4">
        <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald">
          {eyebrow}
        </div>
        <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-1.5 text-sm leading-relaxed text-mute">{subtitle}</p>
        ) : null}
      </div>
      <div className="space-y-4 text-sm leading-6 text-ink/90">{children}</div>
    </section>
  );
}

export function Callout({
  title,
  tone = "neutral",
  children,
}: {
  title: string;
  tone?: "emerald" | "neutral";
  children: ReactNode;
}) {
  return (
    <div
      className={[
        "rounded-xl border p-4 text-sm leading-6",
        tone === "emerald"
          ? "border-emerald/30 bg-emerald/[0.06] text-ink"
          : "border-line bg-raised/70 text-ink/90",
      ].join(" ")}
    >
      <div
        className={[
          "mb-1 text-xs font-semibold uppercase tracking-wider",
          tone === "emerald" ? "text-emerald" : "text-ink",
        ].join(" ")}
      >
        {title}
      </div>
      <div className="text-sm text-mute">{children}</div>
    </div>
  );
}

export function ContractDirectoryTable({ contracts }: { contracts: VerifiedContract[] }) {
  return (
    <div className="space-y-3">
      <div className="hidden overflow-hidden rounded-xl border border-line bg-[#080B10] md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-raised/80 text-[11px] uppercase tracking-wider text-mute">
              <th className="px-4 py-3 font-medium">Contract</th>
              <th className="px-4 py-3 font-medium">X Layer Mainnet 196 Address</th>
              <th className="px-4 py-3 font-medium text-right">Actions &amp; Verification</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {contracts.map((c) => (
              <tr key={c.name} className="transition-colors hover:bg-raised/40">
                <td className="px-4 py-3.5 align-top">
                  <div className="font-semibold text-ink">{c.name}</div>
                  <div className="mt-0.5 text-[11px] text-mute">{c.role}</div>
                </td>
                <td className="px-4 py-3.5 align-top">
                  <code className="tabular break-all rounded bg-raised px-2 py-1 text-xs text-ink">
                    {c.address}
                  </code>
                </td>
                <td className="px-4 py-3.5 align-top">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <CopyButton
                      value={c.address}
                      label="Copy"
                      ariaLabel={"Copy " + c.name + " address"}
                      compact
                    />
                    <a
                      href={"https://www.oklink.com/xlayer/address/" + c.address}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-emerald/40 hover:text-emerald"
                    >
                      OKLink Explorer &#8599;
                    </a>
                    <a
                      href={"https://repo.sourcify.dev/196/" + c.address}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald/30 bg-emerald/10 px-2.5 py-1 text-[11px] font-medium text-emerald transition-colors hover:bg-emerald/20"
                    >
                      <ShieldIcon />
                      Sourcify &#8599;
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 md:hidden">
        {contracts.map((c) => (
          <div key={c.name} className="rounded-xl border border-line bg-[#080B10] p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">{c.name}</div>
                <div className="mt-0.5 text-xs text-mute">{c.role}</div>
              </div>
              <CopyButton
                value={c.address}
                label="Copy"
                ariaLabel={"Copy " + c.name + " address"}
                compact
              />
            </div>
            <div className="mt-2.5 rounded-lg bg-raised px-2.5 py-2">
              <code className="tabular block break-all text-xs text-ink">{c.address}</code>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <a
                href={"https://www.oklink.com/xlayer/address/" + c.address}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-medium text-ink hover:border-emerald/40 hover:text-emerald"
              >
                OKLink Explorer &#8599;
              </a>
              <a
                href={"https://repo.sourcify.dev/196/" + c.address}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald/30 bg-emerald/10 px-2.5 py-1.5 text-xs font-medium text-emerald hover:bg-emerald/20"
              >
                <ShieldIcon />
                Sourcify Verified &#8599;
              </a>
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
  return (
    <div className="flex items-start justify-between gap-2 rounded-xl border border-line bg-raised/70 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-mute">{label}</div>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="tabular mt-0.5 block break-all text-xs text-ink hover:text-emerald hover:underline"
          >
            {value}
          </a>
        ) : (
          <div className="tabular mt-0.5 break-all text-xs text-ink">{value}</div>
        )}
      </div>
      <CopyButton value={value} label="Copy" ariaLabel={"Copy " + label} compact />
    </div>
  );
}

export function MobileToc({ items }: { items: TocItem[] }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="panel rounded-2xl lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="mobile-docs-toc"
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-ink"
      >
        <span className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald">
            Table of Contents
          </span>
          <span className="text-xs text-mute">({items.length} sections)</span>
        </span>
        <span className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs text-mute">
          {open ? "Hide" : "Show"}
        </span>
      </button>
      {open ? (
        <nav
          id="mobile-docs-toc"
          aria-label="Mobile documentation table of contents"
          className="grid grid-cols-1 gap-1 border-t border-line px-3 py-3 sm:grid-cols-2"
        >
          {items.map((item) => (
            <a
              key={item.id}
              href={"#" + item.id}
              onClick={() => setOpen(false)}
              className="rounded-lg px-3 py-2 text-sm text-mute transition-colors hover:bg-raised hover:text-emerald"
            >
              {item.label}
            </a>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

export function DesktopToc({
  items,
  siteUrl,
  xUrl,
  xHandle,
  githubUrl,
}: {
  items: TocItem[];
  siteUrl: string;
  xUrl: string;
  xHandle: string;
  githubUrl: string;
}) {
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

  const traderItems = items.filter((item) => item.group === "trader");
  const protocolItems = items.filter((item) => item.group === "protocol");

  return (
    <aside className="panel hidden min-w-0 rounded-2xl p-4 lg:sticky lg:top-24 lg:block lg:self-start">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
        On this page
      </div>

      <nav aria-label="Documentation table of contents" className="space-y-4">
        <div>
          <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-emerald">
            Trader &amp; Creator Guide
          </div>
          <ul className="space-y-0.5">
            {traderItems.map((item) => {
              const active = activeId === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={"#" + item.id}
                    onClick={() => setActiveId(item.id)}
                    className={[
                      "block rounded-lg border-l-2 px-2.5 py-1.5 text-sm transition-colors",
                      active
                        ? "border-emerald bg-emerald/[0.08] font-medium text-emerald"
                        : "border-transparent text-mute hover:bg-raised hover:text-ink",
                    ].join(" ")}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-emerald">
            Protocol &amp; Developers
          </div>
          <ul className="space-y-0.5">
            {protocolItems.map((item) => {
              const active = activeId === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={"#" + item.id}
                    onClick={() => setActiveId(item.id)}
                    className={[
                      "block rounded-lg border-l-2 px-2.5 py-1.5 text-sm transition-colors",
                      active
                        ? "border-emerald bg-emerald/[0.08] font-medium text-emerald"
                        : "border-transparent text-mute hover:bg-raised hover:text-ink",
                    ].join(" ")}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-mute">
          Resources
        </div>
        <div className="flex flex-col gap-1.5 text-xs">
          <a
            href={siteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mute transition-colors hover:text-emerald"
          >
            okpad.family &#8599;
          </a>
          <a
            href={xUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mute transition-colors hover:text-emerald"
          >
            X ({xHandle}) &#8599;
          </a>
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mute transition-colors hover:text-emerald"
          >
            GitHub Repository &#8599;
          </a>
        </div>
      </div>
    </aside>
  );
}
