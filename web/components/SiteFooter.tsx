import { BrandMark } from "@/components/BrandMark";
import { GithubFooterLink } from "@/components/GithubStarButton";
import { KairoVersionMark } from "@/components/TraderEasterEgg";
import { APP_DOMAIN, APP_NAME, APP_SITE_URL, APP_X_HANDLE, APP_X_URL } from "@/lib/config";

export function SiteFooter({ padded = false }: { padded?: boolean }) {
  return (
    <footer
      className={`mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 text-xs text-mute sm:px-4 ${
        padded ? "pb-32 md:pb-6" : "pb-6"
      }`}
    >
      <BrandMark size={18} />
      {APP_NAME} ·{" "}
      <a className="text-cobalt" href={APP_SITE_URL} target="_blank" rel="noopener noreferrer">
        {APP_DOMAIN}
      </a>{" "}
      ·{" "}
      <a className="text-cobalt" href={APP_X_URL} target="_blank" rel="noopener noreferrer">
        {APP_X_HANDLE}
      </a>{" "}
      · <GithubFooterLink /> · <KairoVersionMark />
    </footer>
  );
}
