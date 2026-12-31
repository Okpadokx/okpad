import { NotFoundPage } from "@/components/NotFoundPage";

export default function TokenNotFound() {
  return (
    <NotFoundPage title="No OKPad token at this address">
      <p>
        Check that the whole address was copied. It starts with 0x and has 42 characters. If someone sent you this link to buy a token, that token isn&apos;t listed on OKPad.
      </p>
      <p className="mt-3">Just launched it? Wait a few seconds and reload this page.</p>
    </NotFoundPage>
  );
}
