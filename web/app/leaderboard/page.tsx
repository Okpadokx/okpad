import { LeaderboardView } from "@/components/leaderboard/LeaderboardView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export default async function LeaderboardPage() {
  const { tx } = await serverText();
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title={tx(en.LaunchApp.leaderboard)} />
      <LeaderboardView />
      <SiteFooter />
    </div>
  );
}
