import { NotFoundPage } from "@/components/NotFoundPage";

export default function ProfileNotFound() {
  return (
    <NotFoundPage title="This isn't a wallet address">
      <p>Profile links end with a full wallet address: 0x followed by 40 letters and numbers. Copy the address again and make sure nothing is cut off.</p>
    </NotFoundPage>
  );
}
