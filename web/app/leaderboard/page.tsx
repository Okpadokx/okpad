import { LeaderboardView } from "@/components/leaderboard/LeaderboardView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { serverText } from "@/lib/i18n/server";

export default function LeaderboardPage() {
  const { t } = await serverText();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("Leaderboard")} />
      <LeaderboardView />
      <SiteFooter />
    </div>
  );
}
