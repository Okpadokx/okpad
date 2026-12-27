"use client";

import { useParams } from "next/navigation";
import { TokenView } from "@/components/TokenView";

export default function TokenAddressPage() {
  const params = useParams<{ address: string }>();
  const raw = typeof params.address === "string" ? decodeURIComponent(params.address) : "";
  return <TokenView rawAddress={raw} />;
}
