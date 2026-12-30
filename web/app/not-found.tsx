import type { Metadata } from "next";
import { NotFoundPage } from "@/components/NotFoundPage";
import { APP_NAME } from "@/lib/config";
import { T } from "@/components/T";

export const metadata: Metadata = { title: `Page not found | ${APP_NAME}` };

export default function NotFound() {
  return (
    <NotFoundPage title="This page doesn't exist">
      <p><T k="notfound.theLinkMayBeOld" /></p>
    </NotFoundPage>
  );
}
