import type { Metadata } from "next";
import { NotFoundPage } from "@/components/NotFoundPage";
import { APP_NAME } from "@/lib/config";
import { T, serverText } from "@/lib/i18n/server";

export const metadata: Metadata = { title: `Page not found | ${APP_NAME}` };

export default function NotFound() {
  const { t } = await serverText();
  return (
    <NotFoundPage title={t("This page doesn't exist")}>
      <p><T>The link may be old or mistyped. To open a token or a wallet, search for its address from the home page.</T></p>
    </NotFoundPage>
  );
}
