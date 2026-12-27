"use client";

import { useParams } from "next/navigation";
import { ProfileView } from "@/components/ProfileView";

export default function ProfileAddressPage() {
  const params = useParams<{ address: string }>();
  const raw = typeof params.address === "string" ? decodeURIComponent(params.address) : "";
  return <ProfileView rawAddress={raw} />;
}
