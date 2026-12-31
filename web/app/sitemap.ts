import type { MetadataRoute } from "next";
import { APP_SITE_URL, BUILD_PAGE_ENABLED } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const routes: { path: string; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"]; priority: number }[] = [
    { path: "/", changeFrequency: "hourly", priority: 1 },
    { path: "/analytics", changeFrequency: "hourly", priority: 0.8 },
    { path: "/claim", changeFrequency: "daily", priority: 0.6 },
    { path: "/leaderboard", changeFrequency: "hourly", priority: 0.8 },
    { path: "/docs", changeFrequency: "weekly", priority: 0.7 },
    ...(BUILD_PAGE_ENABLED ? [{ path: "/build", changeFrequency: "weekly" as const, priority: 0.7 }] : []),
    { path: "/referrals", changeFrequency: "weekly", priority: 0.5 },
    { path: "/profile", changeFrequency: "daily", priority: 0.5 },
    { path: "/terms", changeFrequency: "monthly", priority: 0.3 },
    { path: "/privacy", changeFrequency: "monthly", priority: 0.3 },
  ];
  return routes.map((route) => ({
    url: route.path === "/" ? `${APP_SITE_URL}/` : `${APP_SITE_URL}${route.path}`,
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
