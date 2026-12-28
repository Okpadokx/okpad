import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { GithubMark } from "@/components/GithubStarButton";
import { APP_GITHUB_URL, APP_NAME, APP_X_HANDLE, APP_X_URL } from "@/lib/config";

const EXPLORER_URL = "https://www.oklink.com/xlayer/address/0x404d34F44eE7774d87b2de1F67553b3B94b756bc";
const SECURITY_URL = `${APP_GITHUB_URL}/actions/workflows/security.yml`;

const PROTOCOL_LINKS = [
  { label: "Docs", href: "/docs", internal: true },
  { label: "Builders", href: APP_GITHUB_URL, internal: false },
  { label: "Explorer", href: EXPLORER_URL, internal: false },
  { label: "Security", href: SECURITY_URL, internal: false },
] as const;

const LEGAL_LINKS = [
  { label: "Terms", href: "/terms" },
  { label: "Privacy", href: "/privacy" },
] as const;

function XMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function ExternalArrow() {
  return (
    <span aria-hidden="true" className="ml-1.5 text-[11px] text-mute/70 transition-colors group-hover:text-cta">
      ↗
    </span>
  );
}

const rowLink =
  "group inline-flex items-center rounded-md py-1.5 text-sm text-mute transition-colors hover:text-ink focus-visible:outline-none focus-visible:text-cta";

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-paper text-mute transition-colors hover:border-cta hover:text-cta focus-visible:outline-none focus-visible:border-cta focus-visible:text-cta";

export function SiteFooter({ padded = false }: { padded?: boolean }) {
  return (
    <footer
      className={`mt-10 border-t border-line bg-[#0C1017] ${padded ? "pb-28 md:pb-0" : ""}`}
      data-testid="site-footer"
    >
      <div className="h-px w-full bg-gradient-to-r from-transparent via-cta/40 to-transparent" aria-hidden="true" />
      <div className="mx-auto max-w-6xl px-3 sm:px-4">
        <div className="grid gap-8 py-8 sm:grid-cols-2 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.8fr)] md:gap-10 md:py-10">
          <div className="min-w-0 sm:col-span-2 md:col-span-1">
            <div className="flex items-center gap-2.5">
              <BrandMark size={30} />
              <span className="font-display text-base font-semibold tracking-tight text-ink">{APP_NAME}</span>
              <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-mute">
                X Layer
              </span>
            </div>
            <p className="mt-3 max-w-xs text-sm leading-6 text-mute">Direct Uniswap V3 token launchpad on X Layer.</p>
            <div className="mt-4 flex items-center gap-2">
              <a
                href={APP_X_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`OKPad on X (${APP_X_HANDLE})`}
                title={`OKPad on X (${APP_X_HANDLE})`}
                className={iconButton}
              >
                <XMark size={15} />
              </a>
              <a
                href={APP_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="OKPad on GitHub"
                title="OKPad on GitHub"
                className={iconButton}
              >
                <GithubMark size={16} />
              </a>
            </div>
          </div>

          <nav aria-label="Protocol" className="min-w-0">
            <p className="border-b border-line pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-mute">Protocol</p>
            <ul className="mt-2 flex flex-col">
              {PROTOCOL_LINKS.map((item) => (
                <li key={item.label}>
                  {item.internal ? (
                    <Link href={item.href} target="_blank" rel="noopener noreferrer" className={rowLink}>
                      <span>{item.label}</span>
                      <ExternalArrow />
                    </Link>
                  ) : (
                    <a href={item.href} target="_blank" rel="noopener noreferrer" className={rowLink}>
                      <span>{item.label}</span>
                      <ExternalArrow />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label="Legal" className="min-w-0">
            <p className="border-b border-line pb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-mute">Legal</p>
            <ul className="mt-2 flex flex-col">
              {LEGAL_LINKS.map((item) => (
                <li key={item.label}>
                  <Link href={item.href} className={rowLink}>
                    <span>{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="flex flex-col gap-2 border-t border-line py-5 text-xs leading-5 text-mute md:flex-row md:items-start md:justify-between md:gap-8">
          <p className="max-w-3xl">
            © 2026 OKPad. Non-custodial software interface for X Layer. OKPad does not custody funds, execute
            transactions on your behalf, or provide financial, legal, or tax advice. Tokens are created by third parties
            and carry high risk.
          </p>
          <p className="shrink-0 font-mono text-[11px] tracking-wide text-mute/80">okpad.family</p>
        </div>
      </div>
    </footer>
  );
}
