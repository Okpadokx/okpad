import { LeaderboardView } from "@/components/leaderboard/LeaderboardView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export default function LeaderboardPage() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <a href="#main" className="skip-link">
        Skip to the page
      </a>
      <SiteHeader title="Leaderboard" />
      <LeaderboardView />
      <SiteFooter />
    </div>
  );
}
