import { NotFoundPage } from "@/components/NotFoundPage";
import { T, serverText } from "@/lib/i18n/server";

export default function ProfileNotFound() {
  const { t } = await serverText();
  return (
    <NotFoundPage title={t("This isn't a wallet address")}>
      <p><T>Profile links end with a full wallet address: 0x followed by 40 letters and numbers. Copy the address again and make sure nothing is cut off.</T></p>
    </NotFoundPage>
  );
}
