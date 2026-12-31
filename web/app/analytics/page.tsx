import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { AnalyticsView } from "@/components/analytics/AnalyticsView";

export default function AnalyticsPage() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <a href="#main" className="skip-link">
        Skip to the page
      </a>
      <SiteHeader title="Analytics" />
      <AnalyticsView />
      <SiteFooter />
    </div>
  );
}
