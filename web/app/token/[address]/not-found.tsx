import { NotFoundPage } from "@/components/NotFoundPage";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export default async function TokenNotFound() {
  const { tx } = await serverText();
  return (
    <NotFoundPage title={tx(en.token_address_notfound.noOkpadTokenAtThis)}>
      <p><T k="token_address_notfound.checkThatTheWholeAddress" /></p>
      <p className="mt-3"><T k="token_address_notfound.justLaunchedItWaitA" /></p>
    </NotFoundPage>
  );
}
