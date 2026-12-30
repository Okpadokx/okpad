import type { Metadata } from "next";
import { NotFoundPage } from "@/components/NotFoundPage";
import { APP_NAME } from "@/lib/config";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export const metadata: Metadata = { title: `Page not found | ${APP_NAME}` };

export default function NotFound() {
  const { tx } = serverText();
  return (
    <NotFoundPage title={tx(en.notfound.thisPageDoesnTExist)}>
      <p><T k="notfound.theLinkMayBeOld" /></p>
    </NotFoundPage>
  );
}
