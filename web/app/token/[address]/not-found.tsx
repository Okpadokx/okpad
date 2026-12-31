import { NotFoundPage } from "@/components/NotFoundPage";
import { T, serverText } from "@/lib/i18n/server";

export default function TokenNotFound() {
  const { t } = await serverText();
  return (
    <NotFoundPage title={t("No OKPad token at this address")}>
      <p>
        <T>Check that the whole address was copied. It starts with 0x and has 42 characters. If someone sent you this link to buy a token, that token isn&apos;t listed on OKPad.</T>
      </p>
      <p className="mt-3"><T>Just launched it? Wait a few seconds and reload this page.</T></p>
    </NotFoundPage>
  );
}
