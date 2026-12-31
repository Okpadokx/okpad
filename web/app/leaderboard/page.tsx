import { LeaderboardView } from "@/components/leaderboard/LeaderboardView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export default function LeaderboardPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="Leaderboard" />
      <LeaderboardView />
      <SiteFooter />
    </div>
  );
}
