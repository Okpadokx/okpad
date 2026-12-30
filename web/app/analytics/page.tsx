import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { AnalyticsView } from "@/components/analytics/AnalyticsView";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export default async function AnalyticsPage() {
  const { tx } = await serverText();
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title={tx(en.LaunchApp.analytics)} />
      <AnalyticsView />
      <SiteFooter />
    </div>
  );
}
