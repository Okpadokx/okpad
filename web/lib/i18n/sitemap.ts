import { localizeHref } from "./locale.ts";

/** Only advertise pages that are enabled in this build. */
export function pageLanguageUrls(path: string, site: string, chineseEnabled: boolean) {
  const base = site.replace(/\/$/, "");
  const en = base + path;
  const zh = base + localizeHref(path, "zh-CN");
  return chineseEnabled ? { en, "zh-CN": zh } : { en };
}
