import { notFound } from "next/navigation";
import { getAddress } from "viem";
import { ProfileView } from "@/components/ProfileView";
import { addressFromPath } from "@/lib/tokenLookup";

/** Any wallet has a profile, even an unused one, so only a malformed address is a 404. */
export default async function ProfileAddressPage({ params }: { params: Promise<{ address: string }> }) {
  const address = addressFromPath((await params).address);
  if (!address) notFound();
  return <ProfileView rawAddress={getAddress(address)} />;
}
