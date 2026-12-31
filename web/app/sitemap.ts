import type { MetadataRoute } from "next";
import { CHINESE_SITE_ENABLED } from "@/lib/features";
import { pageLanguageUrls } from "@/lib/i18n/sitemap";
import { APP_SITE_URL, BUILD_PAGE_ENABLED } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const routes: { path: string; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"]; priority: number }[] = [
    { path: "/", changeFrequency: "hourly", priority: 1 },
    { path: "/analytics", changeFrequency: "hourly", priority: 0.8 },
    { path: "/leaderboard", changeFrequency: "hourly", priority: 0.8 },
    { path: "/docs", changeFrequency: "weekly", priority: 0.7 },
    ...(BUILD_PAGE_ENABLED ? [{ path: "/build", changeFrequency: "weekly" as const, priority: 0.7 }] : []),
    { path: "/referrals", changeFrequency: "weekly", priority: 0.5 },
    { path: "/profile", changeFrequency: "daily", priority: 0.5 },
    { path: "/terms", changeFrequency: "monthly", priority: 0.3 },
    { path: "/privacy", changeFrequency: "monthly", priority: 0.3 },
  ];
  return routes.flatMap((route) => {
    const languages = pageLanguageUrls(route.path, APP_SITE_URL, CHINESE_SITE_ENABLED);
    const entry = { lastModified, changeFrequency: route.changeFrequency, priority: route.priority };
    if ("zh-CN" in languages && languages["zh-CN"]) {
      const alternates = { languages: { en: languages.en, "zh-CN": languages["zh-CN"] } };
      return [languages.en, languages["zh-CN"]].map((url) => ({ ...entry, url, alternates }));
    }
    return [{ ...entry, url: languages.en }];
  });
}
