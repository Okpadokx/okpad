import Link from "next/link";
import { readTiles, type MapPayload } from "@/lib/burnMap";
import type { MetricsResponse, ProofVersion } from "@/lib/metrics/types";

const OKLINK = "https://www.oklink.com/xlayer";
const link = "text-ink underline decoration-white/20 underline-offset-4 hover:decoration-white/60";

function txUrl(hash: string) {
  return `${OKLINK}/tx/${hash}`;
}

function addressUrl(address: string) {
  return `${OKLINK}/address/${address}`;
}

function short(value: string) {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

function sumDecimal(values: string[]): string {
  const scale = 18;
  let total = 0n;
  for (const value of values) {
    const [whole, frac = ""] = value.split(".");
    total += BigInt(whole || "0") * 10n ** BigInt(scale) + BigInt((frac + "0".repeat(scale)).slice(0, scale) || "0");
  }
  const raw = total.toString().padStart(scale + 1, "0");
  const text = `${raw.slice(0, -scale)}.${raw.slice(-scale)}`.replace(/\.?0+$/, "");
  return text || "0";
}

function Figure({ label, value, href }: { label: string; value: string; href: string }) {
  return (
    <div className="border-t border-line py-4">
      <dt className="text-sm text-mute">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold tracking-tight text-ink">
        <a className={link} href={href} target="_blank" rel="noopener noreferrer">
          {value}
        </a>
      </dd>
    </div>
  );
}

function VersionBlock({ row }: { row: ProofVersion }) {
  const fee = row.feeRouter ? addressUrl(row.feeRouter) : OKLINK;
  return (
    <section className="mt-10 border-t border-line pt-7" aria-labelledby={`proof-${row.version}`}>
      <h2 id={`proof-${row.version}`} className="font-display text-lg font-semibold tracking-tight text-ink">
        {row.version}
      </h2>
      <p className="mt-1.5 text-sm text-mute">
        Fee router{" "}
        <a className={link} href={fee} target="_blank" rel="noopener noreferrer">
          {short(row.feeRouter)}
        </a>
        {row.factory ? (
          <>
            {" "}
            · factory{" "}
            <a className={link} href={addressUrl(row.factory)} target="_blank" rel="noopener noreferrer">
              {short(row.factory)}
            </a>
          </>
        ) : null}
      </p>
      <dl className="mt-4 grid gap-x-8 sm:grid-cols-2">
        <Figure label="Buybacks spent" value={`${row.buybackOkb} OKB`} href={fee} />
        <Figure label="Tokens burned" value={row.tokensBurned} href={fee} />
        <Figure label="Holder payouts" value={`${row.holderPayoutOkb} OKB`} href={fee} />
        <Figure label="Fees to treasury" value={`${row.treasuryOkb} OKB`} href={fee} />
        <Figure label="Fees to creators" value={`${row.creatorOkb} OKB`} href={fee} />
      </dl>
      {row.treasuryQuote.length > 0 || row.creatorQuote.length > 0 ? (
        <p className="mt-3 text-sm text-mute">
          Quote fees on this version:{" "}
          {row.treasuryQuote.map((q) => `${q.amount} ${q.symbol} to treasury`).join(", ") || "none to treasury"}
          {"; "}
          {row.creatorQuote.map((q) => `${q.amount} ${q.symbol} to creators`).join(", ") || "none to creators"}.
        </p>
      ) : null}
      <h3 className="mt-6 text-sm font-semibold text-ink">Burn transactions</h3>
      {row.burns.length === 0 ? (
        <p className="mt-2 text-sm text-mute">No buyback burn has been logged on this version.</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] text-sm">
          {row.burns.map((burn) => (
            <li key={burn.txHash} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <a className={link} href={txUrl(burn.txHash)} target="_blank" rel="noopener noreferrer">
                {short(burn.txHash)}
              </a>
              <span className="tabular text-ink">{burn.amount} burned</span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="mt-6 text-sm font-semibold text-ink">Holder payout transactions</h3>
      {row.holderPayouts.length === 0 ? (
        <p className="mt-2 text-sm text-mute">No OKB holder payout has been logged on this version.</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/[0.06] text-sm">
          {row.holderPayouts.map((payout) => (
            <li key={`${payout.txHash}-${payout.blockNumber}-${payout.amount}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <a className={link} href={txUrl(payout.txHash)} target="_blank" rel="noopener noreferrer">
                {short(payout.txHash)}
              </a>
              <span className="tabular text-ink">{payout.amount} OKB</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ProofView({
  metrics,
  map,
  mapEnabled,
}: {
  metrics: MetricsResponse | null;
  map: MapPayload | null;
  mapEnabled: boolean;
}) {
  const versions = metrics?.proof.versions ?? [];
  const buybacks = sumDecimal(versions.map((row) => row.buybackOkb));
  const burned = sumDecimal(versions.map((row) => row.tokensBurned));
  const payouts = sumDecimal(versions.map((row) => row.holderPayoutOkb));
  const treasury = sumDecimal(versions.map((row) => row.treasuryOkb));
  const creators = sumDecimal(versions.map((row) => row.creatorOkb));
  const source = versions[0]?.feeRouter ? addressUrl(versions[0].feeRouter) : `${OKLINK}`;

  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 pb-10 pt-6 sm:px-4 sm:pt-8">
      <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">Proof</h1>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">
        These figures are read from X Layer chain 196. Each total links to the fee contract, and each burn or payout links to its transaction on OKLink.
        {metrics?.updatedAt ? ` Updated ${metrics.updatedAt}.` : ""}
      </p>

      {!metrics ? (
        <p className="mt-8 text-sm text-mute" role="alert">
          X Layer could not be read just now. Reload the page to try again.
        </p>
      ) : (
        <>
          <dl className="mt-8">
            <Figure label="Total buybacks" value={`${buybacks} OKB`} href={source} />
            <Figure label="Total tokens burned" value={burned} href={source} />
            <Figure label="Holder payouts" value={`${payouts} OKB`} href={source} />
            <Figure label="Fees to treasury" value={`${treasury} OKB`} href={source} />
            <Figure label="Fees to creators" value={`${creators} OKB`} href={source} />
          </dl>
          <p className="mt-3 text-sm text-mute">
            Totals add the versions below. Contract reads:{" "}
            {versions.map((row, i) => (
              <span key={row.feeRouter}>
                {i > 0 ? " · " : ""}
                <a className={link} href={addressUrl(row.feeRouter)} target="_blank" rel="noopener noreferrer">
                  {row.version} fee router
                </a>
              </span>
            ))}
          </p>
          {metrics.coverage && !metrics.coverage.complete ? (
            <p className="mt-4 text-sm text-mute">The log scan is still catching up, so fee and payout totals can rise on the next read.</p>
          ) : null}
          {versions.map((row) => (
            <VersionBlock key={row.version + row.feeRouter} row={row} />
          ))}
        </>
      )}

      <section className="mt-10 border-t border-line pt-7" aria-labelledby="proof-map">
        <h2 id="proof-map" className="font-display text-lg font-semibold tracking-tight text-ink">
          Burn Map
        </h2>
        {!mapEnabled ? (
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">
            The Burn Map contracts are not deployed, so there is no live map to read. The rules are on the{" "}
            <Link className={link} href="/docs">
              docs
            </Link>
            .
          </p>
        ) : !map ? (
          <p className="mt-2 text-sm text-mute">The Burn Map could not be read just now.</p>
        ) : (
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">
            {readTiles(map.tiles).filter((tile) => tile.coin >= 0).length} of {map.tiles.length} tiles hold a coin.{" "}
            <Link className={link} href="/map">
              Open the map
            </Link>
            .
          </p>
        )}
      </section>
    </main>
  );
}
