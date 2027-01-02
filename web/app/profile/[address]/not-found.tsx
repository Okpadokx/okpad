import { NotFoundPage } from "@/components/NotFoundPage";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

export default async function ProfileNotFound() {
  const { tx } = await serverText();
  return (
    <NotFoundPage title={tx(en.profile_address_notfound.thisIsnTAWallet)}>
      <p><T k="profile_address_notfound.profileLinksEndWithA" /></p>
    </NotFoundPage>
  );
}
