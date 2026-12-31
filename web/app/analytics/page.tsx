import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { AnalyticsView } from "@/components/analytics/AnalyticsView";
import { serverText } from "@/lib/i18n/server";

export default function AnalyticsPage() {
  const { t } = await serverText();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("Analytics")} />
      <AnalyticsView />
      <SiteFooter />
    </div>
  );
}
