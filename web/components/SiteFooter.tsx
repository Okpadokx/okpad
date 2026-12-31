import Link from "@/components/LocaleLink";
import { BrandMark } from "@/components/BrandMark";
import { GithubMark } from "@/components/GithubStarButton";
import { APP_GITHUB_URL, APP_NAME, APP_X_HANDLE, APP_X_URL, BUILD_PAGE_ENABLED } from "@/lib/config";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

const SECURITY_URL = `${APP_GITHUB_URL}/blob/main/SECURITY.md`;

type FooterLink = { label: string; href: string; external?: boolean };

const GROUPS: { title: string; links: FooterLink[] }[] = [
  {
    title: "OKPad",
    links: [
      { label: "Explore tokens", href: "/?tab=explore" },
      { label: "Launch a token", href: "/?tab=launch" },
      { label: "Analytics", href: "/analytics" },
      { label: "Leaderboard", href: "/leaderboard" },
      { label: "Referrals (not active yet)", href: "/referrals" },
    ],
  },
  {
    title: "Learn",
    links: [
      { label: "Docs", href: "/docs" },
      ...(BUILD_PAGE_ENABLED ? [{ label: "Build", href: "/build" }] : []),
      { label: "Contract addresses", href: "/docs#mainnet-contracts" },
      { label: "Source code", href: APP_GITHUB_URL, external: true },
      { label: "Report a security bug", href: SECURITY_URL, external: true },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms", href: "/terms" },
      { label: "Privacy", href: "/privacy" },
    ],
  },
];

function XMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function ExternalArrow() {
  return (
    <span aria-hidden="true" className="ml-1.5 text-[11px] text-mute transition-colors group-hover:text-cta">
      ↗
    </span>
  );
}

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";

const rowLink = `group inline-flex items-center rounded py-1.5 text-sm text-mute transition-colors hover:text-ink ${focus}`;

const iconButton = `inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-paper text-mute transition-colors hover:border-cta hover:text-cta ${focus}`;

export function SiteFooter({ padded = false }: { padded?: boolean }) {
  const { t } = useLocale();
  return (
    <footer
      className={`mt-12 border-t border-line bg-[#0D0E11] ${padded ? "pb-28 md:pb-0" : ""}`}
      data-testid="site-footer"
    >
      <div className="mx-auto max-w-6xl px-3 sm:px-4">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 py-8 md:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))] md:gap-10 md:py-10">
          <div className="col-span-2 min-w-0 md:col-span-1">
            <div className="flex items-center gap-2.5">
              <BrandMark size={30} />
              <span className="font-display text-base font-semibold tracking-tight text-ink">{APP_NAME}</span>
            </div>
            <p className="mt-2 max-w-[260px] text-sm leading-relaxed text-mute"><T>Launch and trade tokens on X Layer.</T></p>
            <div className="mt-4 flex items-center gap-2">
              <a
                href={APP_X_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t`OKPad on X (${APP_X_HANDLE})`}
                title={t`OKPad on X (${APP_X_HANDLE})`}
                className={iconButton}
              >
                <XMark size={15} />
              </a>
              <a
                href={APP_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("OKPad on GitHub")}
                title={t("OKPad on GitHub")}
                className={iconButton}
              >
                <GithubMark size={16} />
              </a>
            </div>
          </div>

          {GROUPS.map((group) => (
            <nav key={group.title} aria-label={group.title} className="min-w-0">
              <p className="text-sm font-semibold text-ink">{group.title}</p>
              <ul className="mt-2 flex flex-col">
                {group.links.map((item) => (
                  <li key={item.label}>
                    {item.external ? (
                      <a href={item.href} target="_blank" rel="noopener noreferrer" className={rowLink}>
                        {item.label}
                        <ExternalArrow />
                      </a>
                    ) : item.href.startsWith("/?") ? (
                      // A full page load: on the home page itself, a client link would not switch the tab.
                      <a href={item.href} className={rowLink}>
                        {item.label}
                      </a>
                    ) : (
                      <Link href={item.href} className={rowLink}>
                        {item.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="flex flex-col gap-2 border-t border-line py-5 text-xs leading-5 text-mute md:flex-row md:items-start md:justify-between md:gap-8">
          <p className="max-w-3xl">
            <T>© 2026 OKPad. OKPad never holds your funds or signs for you, and nothing here is
            financial, legal or tax advice. Anyone can launch a token, OKPad does not review them, and you can lose
            everything you put in.</T>
          </p>
        </div>
      </div>
    </footer>
  );
}
