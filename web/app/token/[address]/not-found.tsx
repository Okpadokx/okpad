import { NotFoundPage } from "@/components/NotFoundPage";
import { T } from "@/components/T";

export default function TokenNotFound() {
  return (
    <NotFoundPage title="No OKPad token at this address">
      <p><T k="token_address_notfound.checkThatTheWholeAddress" /></p>
      <p className="mt-3"><T k="token_address_notfound.justLaunchedItWaitA" /></p>
    </NotFoundPage>
  );
}
