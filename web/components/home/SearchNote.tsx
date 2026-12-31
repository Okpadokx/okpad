import Link from "next/link";
import { isAddress } from "viem";
import type { TokenSearch } from "@/components/home/useTokenSearch";

/** One quiet line under a search box: still searching, failed, or too many matches. */
export function SearchNote({ search, className = "" }: { search: TokenSearch; className?: string }) {
  if (!search.note) return null;
  return (
    <p role="status" aria-busy={search.loading} data-testid="search-note" className={"text-[13px] text-mute " + className}>
      {search.note}
      {search.failed ? (
        <button type="button" className="ml-2 text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60" onClick={search.retry}>
          Search again
        </button>
      ) : null}
    </p>
  );
}

/** A pasted address can always be opened, also in the moment before a new token reaches the search. */
export function OpenAddress({ query }: { query: string }) {
  const address = query.trim();
  if (!isAddress(address, { strict: false })) return null;
  return (
    <Link href={"/token/" + address} className="text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60">
      Open this address
    </Link>
  );
}
