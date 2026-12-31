import Link from "next/link";
import { pillAddr } from "@/lib/format";

export function AddressLink({ address, className }: { address: string; className?: string }) {
  return (
    <Link href={`/profile/${address}`} className={className || "tabular text-cobalt underline underline-offset-4"}>
      {pillAddr(address)}
    </Link>
  );
}
