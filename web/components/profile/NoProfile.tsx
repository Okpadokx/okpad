import Link from "@/components/LocaleLink";
import { ghostButton, pageTitle, primaryButton } from "@/components/earn/styles";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

export function NoProfile({ invalid, onConnect }: { invalid: boolean; onConnect: () => void }) {
  const { t } = useLocale();
  return (
    <section className="py-6 sm:py-10">
      <h1 className={pageTitle}>{invalid ? t("This isn't a wallet address") : t("Your profile")}</h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute">
        {invalid
          ? t("Check that the whole address was copied: 0x followed by 40 letters and numbers.")
          : t("Connect your wallet to see the tokens you launched, what you hold and the fees you can claim.")}
      </p>
      {invalid ? (
        <Link href="/" className={ghostButton + " mt-5 w-full sm:w-auto"}><T>Back to Explore</T></Link>
      ) : (
        <button type="button" onClick={onConnect} data-testid="profile-connect" className={primaryButton + " mt-5 w-full sm:w-auto sm:px-7"}>
          <T>Connect wallet</T>
        </button>
      )}
    </section>
  );
}
