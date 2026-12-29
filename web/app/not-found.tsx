import type { Metadata } from "next";
import { NotFoundPage } from "@/components/NotFoundPage";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = { title: `Page not found | ${APP_NAME}` };

export default function NotFound() {
  return (
    <NotFoundPage title="This page doesn't exist">
      <p>The link may be old or mistyped. To open a token or a wallet, search for its address from the home page.</p>
    </NotFoundPage>
  );
}
