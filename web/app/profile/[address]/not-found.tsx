import { NotFoundPage } from "@/components/NotFoundPage";
import { T } from "@/components/T";

export default function ProfileNotFound() {
  return (
    <NotFoundPage title="This isn't a wallet address">
      <p><T k="profile_address_notfound.profileLinksEndWithA" /></p>
    </NotFoundPage>
  );
}
