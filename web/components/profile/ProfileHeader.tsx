"use client";

import { CopyAddressButton } from "@/components/CopyAddressButton";
import { TokenArtwork } from "@/components/TokenArtwork";
import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { holdingsUsd } from "@/lib/earnings";
import { formatOkb, formatUsdVolume, pillAddr, quoteUnits } from "@/lib/format";
import { socialUrl } from "@/lib/metadata";
import { linkLabel } from "@/lib/outsideLink";
import type { LocalProfile } from "@/lib/profile";
import type { TokenRow } from "@/lib/rpc";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const action =
  "inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-[13px] font-medium text-ink transition-colors hover:border-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald sm:min-h-9";

/** Who this wallet is, and the figures that can be read for it. */
export function ProfileHeader({
  address,
  chainKey,
  profile,
  own,
  owned,
  editing,
  onEdit,
  onVerify,
  balance,
  okbUsd,
  holdings,
  created,
  feeTokens,
}: {
  address: string;
  chainKey: ChainKey;
  profile: LocalProfile;
  own: boolean;
  owned: boolean;
  editing: boolean;
  onEdit: () => void;
  onVerify: () => void;
  /** Null until read, or when it could not be read. */
  balance: bigint | null;
  okbUsd: number;
  holdings: { token: TokenRow; balance: bigint }[] | null;
  created: number | null;
  feeTokens: TokenRow[];
}) {
  const { tx } = useLocale();
  const links = [
    { label: "X", href: socialUrl(profile.xHandle, "x") },
    { label: en.profile_ProfileEditor.telegram, href: socialUrl(profile.telegram, "telegram") },
  ].filter((l) => l.href);
  const heldUsd = holdings ? holdingsUsd(holdings) : null;
  const fees24h = creatorFeeOnVolume(feeTokens.reduce((sum, t) => sum + (t.volume24hUsd || 0), 0), POOL_FEE, CREATOR_BPS);
  const figures: { term: string; value: string; note?: string }[] = [];
  if (created) figures.push({ term: en.profile_CreatedTokens.tokensLaunched, value: String(created) });
  if (fees24h > 0) {
    figures.push({ term: en.profile_ProfileHeader.creatorFees24h, value: "~" + formatUsdVolume(fees24h), note: en.profile_ProfileHeader.estimatedFromVolume });
  }
  if (heldUsd !== null) figures.push({ term: en.profile_ProfileHeader.okpadTokensHeld, value: formatUsdVolume(heldUsd), note: `${holdings!.length} ${holdings!.length === 1 ? "token" : "tokens"}` });
  if (balance !== null) figures.push({ term: en.profile_ProfileHeader.okbInWallet, value: formatOkb(balance), note: okbUsd > 0 ? formatUsdVolume(quoteUnits(balance) * okbUsd) : undefined });

  return (
    <header data-testid="profile-header">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-4 sm:gap-x-5">
        <TokenArtwork address={address} className="w-20 rounded-xl sm:w-[116px] sm:rounded-2xl" />
        <div className="min-w-0">
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">
            {profile.displayName || <span className="tabular tracking-normal">{pillAddr(address)}</span>}
          </h1>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-mute">
            {own ? <span><T k="profile_ProfileHeader.yourProfile" vars={{ v0: owned ? tx(en.profile_ProfileHeader.ownershipVerified) : "" }} /></span> : <span><T k="profile_ProfileHeader.walletOnXLayer" /></span>}
            {links.map((l) => (
              <a key={l.label} className="text-cobalt hover:underline" href={l.href} target="_blank" rel="noopener noreferrer nofollow">
                {linkLabel(l.href)}
              </a>
            ))}
          </p>
          {profile.bio ? <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink">{profile.bio}</p> : null}
          <div className="mt-3 hidden flex-wrap gap-2 sm:flex">{buttons()}</div>
        </div>
        <div className="col-span-2 flex flex-wrap gap-2 sm:hidden">{buttons()}</div>
      </div>
      {figures.length > 0 ? (
        <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-5 sm:flex sm:flex-wrap sm:gap-x-14" data-testid="profile-figures">
          {figures.map((f) => (
            <div key={tx(f.term)} className="min-w-0">
              <dt className="text-[13px] text-mute">{tx(f.term)}</dt>
              <dd className="tabular mt-0.5 text-xl font-semibold text-ink sm:text-2xl">{f.value}</dd>
              {f.note ? <dd className="mt-0.5 text-xs text-mute">{tx(f.note)}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
    </header>
  );

  function buttons() {
    return (
      <>
        <CopyAddressButton address={address} label={tx(en.WalletControls.copyAddress)} showAddress={Boolean(profile.displayName)} className={action} />
        <a className={action} href={explorerAddressUrl(chainKey, address)} target="_blank" rel="noopener noreferrer"><T k="WalletControls.okxExplorer" /></a>
        {own ? (
          <button type="button" className={action} aria-expanded={editing} onClick={onEdit}>
            {editing ? tx(en.profile_ProfileHeader.closeEditor) : tx(en.profile_ProfileHeader.editProfile)}
          </button>
        ) : null}
        {own && !owned ? (
          <button type="button" className={action} onClick={onVerify}><T k="profile_ProfileHeader.verifyOwnership" /></button>
        ) : null}
      </>
    );
  }
}
