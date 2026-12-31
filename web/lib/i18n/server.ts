import { createElement, Fragment, cache, type ReactNode } from "react";
import { headers } from "next/headers";
import { zhAll } from "@/messages/zh/all";
import { LOCALE_HEADER, type Locale } from "./locale";
import { english, type Text } from "./text";
import { translated } from "./translated";

/** For server components only. This file holds the whole Chinese catalog, which must never reach a browser. */
const chinese = translated("zh-CN", zhAll);

export function serverTextFor(locale: Locale): Text {
  return locale === "zh-CN" ? chinese : english;
}

export const requestLocale = cache(async (): Promise<Locale> => ((await headers()).get(LOCALE_HEADER) === "zh-CN" ? "zh-CN" : "en"));

export async function serverText(): Promise<Text> {
  return serverTextFor(await requestLocale());
}

/** <T> for pages that render on the server. Client components use components/T. */
export async function T({ children }: { children: ReactNode }) {
  return createElement(Fragment, null, (await serverText()).rich(children));
}
