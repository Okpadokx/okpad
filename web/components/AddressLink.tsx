import Link from "@/components/LocaleLink";
import { pillAddr } from "@/lib/format";

export function AddressLink({ address, className }: { address: string; className?: string }) {
  return (
    <Link href={`/profile/${address}`} className={className || "tabular text-cobalt"}>
      {pillAddr(address)}
    </Link>
  );
}
