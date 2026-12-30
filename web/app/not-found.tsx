import { requestLocale } from "@/lib/i18n/server";
import { translateText } from "@/lib/i18n/messages";
import type { Metadata } from "next";
import { NotFoundPage } from "@/components/NotFoundPage";
import { APP_NAME } from "@/lib/config";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translateText(await requestLocale(), `Page not found | ${APP_NAME}`) };
}

export default async function NotFound() {
  const { tx } = await serverText();
  return (
    <NotFoundPage title={tx(en.notfound.thisPageDoesnTExist)}>
      <p><T k="notfound.theLinkMayBeOld" /></p>
    </NotFoundPage>
  );
}
