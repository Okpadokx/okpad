"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { ShieldIcon } from "@/components/BrandMark";
import { FeeSplitBar } from "@/components/FeeSplitBar";
import { GithubStarButton } from "@/components/GithubStarButton";
import { SiteFooter } from "@/components/SiteFooter";
import {
  APP_GITHUB_URL,
  APP_NAME,
  APP_SITE_URL,
  APP_X_HANDLE,
  APP_X_URL,
  FEE_ROUTER_ADDRESS,
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  HOLDER_DIVIDEND_POOL_IMPLEMENTATION,
  LAUNCHPAD_ADDRESS,
  LAUNCH_FEE_OKB,
  LP_LOCKER_ADDRESS,
  MAIN_TOKEN_ADDRESS,
  PLATFORM_TREASURY_ADDRESS,
  TAX_ROUTER_ADDRESS,
  TEST_LP_NFT_ID,
  TEST_POOL_ADDRESS,
  TEST_TOKEN_ADDRESS,
  mainTokenUnset,
} from "@/lib/config";
import { CHAINS, explorerAddressUrl } from "@/lib/chains";
import { QUOTE_ASSETS } from "@/lib/quotes";

const SECTIONS = [
  { id: "intro", title: "Introduction and architecture" },
  { id: "quickstart", title: "Quickstart" },
  { id: "launchpad", title: "Direct Uniswap V3 launchpad" },
  { id: "quotes", title: "Quote pairs" },
  { id: "tax", title: "Launch tax" },
  { id: "launch", title: "Launch a token" },
  { id: "trade", title: "Trade a token" },
  { id: "fees", title: "Fee split and buyback-and-burn" },
  { id: "contracts", title: "Smart contracts and ABIs" },
  { id: "security", title: "Security and non-custodial model" },
  { id: "faq", title: "FAQ" },
  { id: "vision", title: "Bigger Picture & Vision" },
  { id: "builders", title: "How We Support Builders & Creators" },
];

export default function DocsPage() {
  const [q, setQ] = useState("");
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return SECTIONS;
    return SECTIONS.filter((s) => s.title.toLowerCase().includes(needle) || s.id.includes(needle));
  }, [q]);

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-4">
          <div>
            <div className="flex items-center gap-2 font-display text-lg font-semibold">
              <BrandMark size={28} />
              {APP_NAME} docs
            </div>
            <div className="text-sm text-mute">
              <a className="text-cobalt" href={APP_SITE_URL} target="_blank" rel="noopener noreferrer">
                okpad.family
              </a>
              {" · "}
              <a className="text-cobalt" href={APP_X_URL} target="_blank" rel="noopener noreferrer">
                {APP_X_HANDLE}
              </a>
              {" · "}
              <a className="text-cobalt" href={APP_GITHUB_URL} target="_blank" rel="noopener noreferrer">
                GitHub
              </a>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <GithubStarButton />
            <Link href="/" className="rounded-lg border border-line px-3 py-1.5 text-sm text-mute">
              Back to app
            </Link>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl min-w-0 gap-1 overflow-x-auto px-3 pb-2 lg:hidden sm:px-4" aria-label="Docs sections">
          {visible.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="shrink-0 rounded border border-line bg-card px-2.5 py-1.5 text-xs text-mute">
              {s.title}
            </a>
          ))}
        </nav>
      </header>
      <main className="mx-auto grid max-w-6xl gap-4 px-3 py-4 sm:px-4 lg:grid-cols-[240px_1fr]">
        <aside className="panel hidden min-w-0 rounded-2xl p-3 lg:sticky lg:top-20 lg:block lg:self-start">
          <input
            className="mb-3 w-full rounded-xl border border-line px-3 py-2 text-sm"
            placeholder="Search sections"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <nav className="flex flex-col gap-1" aria-label="Docs sidebar">
            {visible.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="rounded px-2 py-1.5 text-sm text-mute hover:bg-raised hover:text-ink">
                {s.title}
              </a>
            ))}
          </nav>
          <div className="mt-3 border-t border-line pt-3 text-xs text-mute">
            <a className="text-cobalt" href={APP_SITE_URL} target="_blank" rel="noopener noreferrer">
              okpad.family
            </a>
            {" · "}
            <a className="text-cobalt" href={APP_X_URL} target="_blank" rel="noopener noreferrer">
              {APP_X_HANDLE}
            </a>
            {" · "}
            <a className="text-cobalt" href={APP_GITHUB_URL} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </div>
        </aside>
        <article className="min-w-0 space-y-4 break-words">
          <div className="lg:hidden">
            <input
              className="w-full rounded border border-line px-3 py-2 text-sm"
              placeholder="Search sections"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>

          <Section id="intro" title="Introduction and architecture">
            <p>
              {APP_NAME} launches each token directly into a Uniswap V3 1% pool on X Layer. The pair quote is one of 32 live assets: OKB, xBTC, xETH, xSOL, USDC, USDG, USDT0, or a verified xStock wrapper. The full 1,000,000,000 supply is deposited as single-sided liquidity and the LP NFT is locked in LpLocker from block 1. Site:{" "}
              <a className="text-cobalt" href={APP_SITE_URL} target="_blank" rel="noopener noreferrer">
                okpad.family
              </a>
              . X:{" "}
              <a className="text-cobalt" href={APP_X_URL} target="_blank" rel="noopener noreferrer">
                {APP_X_HANDLE}
              </a>
              . GitHub:{" "}
              <a className="text-cobalt" href={APP_GITHUB_URL} target="_blank" rel="noopener noreferrer">
                GitHub
              </a>
              .
            </p>
            <p>Collected pool fees split 70% to the token creator fee recipient, 10% to the platform treasury, and 20% to buy back and burn the main platform token.</p>
            <p>OKPad V1 is LIVE on X Layer Mainnet 196. The network switcher also lists X Layer Testnet chain ID 1952.</p>
          </Section>

          <Section id="quickstart" title="Quickstart">
            <p>Install OKX Wallet or another injected EVM wallet. Connect from the header, then add or switch to X Layer.</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Mainnet RPC: {CHAINS.mainnet.rpcUrl}</li>
              <li>Mainnet chain ID: 196</li>
              <li>Testnet RPC: {CHAINS.testnet.rpcUrl}</li>
              <li>Testnet chain ID: 1952</li>
              <li>Gas token: OKB, 18 decimals</li>
            </ul>
            <p>
              Mainnet explorer:{" "}
              <a className="text-cobalt" href={CHAINS.mainnet.explorer}>
                {CHAINS.mainnet.explorer}
              </a>
            </p>
          </Section>

          <Section id="launchpad" title="Direct Uniswap V3 launchpad">
            <p>Each launch creates or reuses the 1% fee tier pool with tick spacing 200. No OKB is required for the LP deposit. The position starts at the selected market-cap tick and extends to the far tick so the pool holds only the launch token until buyers arrive.</p>
            <p>Starting market-cap presets are 32 OKB default, 100 OKB, and 200 OKB. The default 32 OKB open is about $2.7k at the live OKB price near $84.50.</p>
            <p>Both token orderings are supported: token address below the quote, and token address above the quote.</p>
            <p>Launch pools stay on Uniswap V3 because live X Layer xStock and USDC liquidity already routes on V3. Tax is collected by TaxRouter on OKPad-routed swaps. Launch tokens remain standard ERC-20s, so a direct Uniswap V3 swap still works.</p>
          </Section>

          <Section id="quotes" title="Quote pairs">
            <p>The owner allowlist includes 32 live launch quotes whose address, symbol, decimals, and bytecode were verified on X Layer 196: OKB, xBTC, xETH, xSOL, USDC, USDG, USDT0, and 25 wrapped xStocks.</p>
            {QUOTE_ASSETS.map((asset) => (
              <CopyRow key={asset.id} label={`${asset.symbol} · ${asset.decimals} decimals`} value={asset.address} />
            ))}
            <p>USDC, USDG, USDT0, wrapped majors, and xStock default starting market caps target about $3,000 from live pool prices. OKB keeps the 32 / 100 / 200 presets.</p>
          </Section>

          <Section id="tax" title="Launch tax">
            <p>Standard launches use the 1% Uniswap V3 pool fee and 0% tax. A creator can choose 1%, 2%, 3%, 4%, or 5% tax at launch. The hard cap is 5% or 500 bps. Tax above 5% reverts.</p>
            <p>The selected tax is stored on the factory at launch and cannot be raised, paused, or cleared later. The token has no mint, pause, blacklist, or transfer-tax function.</p>
            <p>TaxRouter takes the tax on buys and sells routed through OKPad and sends that tax through the same 70/10/20 split. Direct pool swaps pay only the 1% pool fee.</p>
          </Section>

          <Section id="launch" title="Launch a token">
            <p>Open Launch, fill name, ticker, artwork URL, description, and optional social links. Artwork and links must use https:// or ipfs://.</p>
            <p>The launch fee is {LAUNCH_FEE_OKB} OKB and goes to the platform treasury. Any extra OKB in the same transaction is an optional creator buy through SwapRouter02.</p>
            <p>Set a custom creator fee recipient wallet address (0x...) if the 70% share should go to a wallet other than the launcher. Leave it blank to use the connected wallet.</p>
            <p>Supply is fixed at 1,000,000,000 tokens. The token has no mint function, no owner, and no transfer tax. Tax, if selected, is immutable and collected by TaxRouter. Tokens are tradable immediately.</p>
          </Section>

          <Section id="trade" title="Trade a token">
            <p>OKB pairs wrap OKB to WOKB and swap through SwapRouter02. Sells swap the token to WOKB and unwrap through unwrapWETH9 so the wallet receives native OKB. USDC and stock pairs can trade with the quote asset directly, or with OKB through a live Uniswap V3 multi-hop. Set slippage before you submit. Quotes come from QuoterV2.</p>
            <p>The Uniswap V3 pool charges a 1% swap fee. LpLocker can collect those fees at any time and route the WOKB side through FeeRouter.</p>
          </Section>

          <Section id="fees" title="Fee split and buyback-and-burn">
            <FeeSplitBar />
            <p>After fees are collected and converted to OKB:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>treasuryShare = fee * 1000 / 10,000</li>
              <li>buybackShare = fee * 2000 / 10,000</li>
              <li>creatorShare = fee - treasuryShare - buybackShare</li>
            </ul>
            <p>Creator and treasury balances use pull claims: claimCreatorFees and claimTreasuryFees. A reverting recipient cannot block later collects.</p>
            <p>Before the main token is locked, the 20% buyback share accumulates in pendingBuybackOKB. executeBuybackAndBurn reverts with MainTokenNotLocked until the owner calls setAndLockMainToken. After that lock, anyone can swap pending OKB through the main token 1% pool and burn the bought tokens, which reduces totalSupply.</p>
            <p>Main Platform Token: Unset (no official token deployed). The 20% buyback share stays in pendingBuybackOKB until an official token is deployed and locked.</p>
          </Section>

          <Section id="contracts" title="Smart contracts and ABIs">
            <p>OKPad V1 is LIVE on X Layer Mainnet 196. These are the verified contract addresses.</p>
            <ContractRow label="DirectLaunchFactory" value={LAUNCHPAD_ADDRESS} sourcify />
            <ContractRow label="FeeRouter" value={FEE_ROUTER_ADDRESS} sourcify />
            <ContractRow label="LpLocker" value={LP_LOCKER_ADDRESS} sourcify />
            <ContractRow label="TaxRouter" value={TAX_ROUTER_ADDRESS} sourcify />
            <ContractRow label="HolderDividendFactory" value={HOLDER_DIVIDEND_FACTORY_ADDRESS} sourcify />
            <ContractRow label="HolderDividendPool implementation" value={HOLDER_DIVIDEND_POOL_IMPLEMENTATION} sourcify />
            <ContractRow label="Platform Treasury" value={PLATFORM_TREASURY_ADDRESS} />
            <CopyRow
              label="Main Platform Token"
              value={mainTokenUnset(MAIN_TOKEN_ADDRESS) ? "Unset (no official token deployed)" : MAIN_TOKEN_ADDRESS}
            />
            <ContractRow label="Live test token OKTEST" value={TEST_TOKEN_ADDRESS} />
            <ContractRow label="OKTEST pool" value={TEST_POOL_ADDRESS} />
            <CopyRow label="OKTEST LP NFT" value={`#${TEST_LP_NFT_ID.toString()} locked in LpLocker`} />
            <ContractRow label="Multicall3" value="0xcA11bde05977b3631167028862bE2a173976CA11" />
            <ContractRow label="Mainnet WOKB" value={CHAINS.mainnet.wokb || ""} />
            <ContractRow label="UniswapV3Factory" value={CHAINS.mainnet.v3Factory || ""} />
            <ContractRow label="NonfungiblePositionManager" value={CHAINS.mainnet.positionManager || ""} />
            <ContractRow label="SwapRouter02" value={CHAINS.mainnet.swapRouter02 || ""} />
            <ContractRow label="QuoterV2" value={CHAINS.mainnet.quoterV2 || ""} />
            <CopyBlock
              value={`launchQuoted(string name, string symbol, string metadataURI, address feeRecipient, uint8 preset, bytes32 salt, uint256 minTokensOut, address quote, uint16 extraTaxBps, uint256 quoteBuyAmount)
collectFees(uint256 tokenId)
claimCreatorFees()
claimTreasuryFees()
setAndLockMainToken(address mainToken)
executeBuybackAndBurn(uint256 minTokensOut)`}
            />
          </Section>

          <Section id="security" title="Security and non-custodial model">
            <p>Tokens mint once to the factory and move into the locked pool. There is no later mint authority, no pause, no blacklist, and no transfer tax. Launch tax cannot be changed after the token is created.</p>
            <p>LpLocker holds the Uniswap V3 LP NFT permanently. It has no withdraw, decreaseLiquidity, transfer, or rescue path.</p>
            <p>Fee claims are pull payments. Writes check the selected chain ID before the wallet signs. Metadata URLs are limited to https:// and ipfs://.</p>
            <p>The contracts do not custody user wallets. Trades and claims are signed by the connected wallet.</p>
          </Section>

          <Section id="faq" title="FAQ">
            <p>Why does the default starting market cap use 32 OKB? That preset opens near $2.7k at $84.30 per OKB. Creators can still choose 100 OKB or 200 OKB.</p>
            <p>Why can counters show 0? The app reads live X Layer Mainnet 196 contracts. It does not invent tokens or volume. Testnet 1952 has no OKPad deployment, so that network stays at zero.</p>
            <p>Who can run buyback and burn? Anyone, after the main token is locked and pendingBuybackOKB is greater than zero.</p>
            <p>What happens to rounding dust? Creator share receives the remainder after the 10% treasury and 20% buyback cuts, so no wei is left unassigned.</p>
            <p>What is the main platform token status today? Main Platform Token: Unset (no official token deployed).</p>
          </Section>

          <Section id="vision" title="Bigger Picture & Vision">
            <p>
              X Layer is the home chain for {APP_NAME}. Mainnet uses chain ID 196. It is a low-cost, fast EVM Layer 2 backed by OKX, so launches, swaps, and fee claims settle with OKB gas and the same wallet flow builders already use on EVM networks.
            </p>
            <p>
              Each launch opens a direct Uniswap V3 single-sided pool. The full supply sits in that pool from block 1, and LpLocker holds the LP NFT permanently. Trading starts on the live pool from the first block. That path removes the bonding-curve graduation step that would later move liquidity. The locked LP has no withdraw, transfer, or decrease path, so the pool stays in place after buyers arrive.
            </p>
            <p>
              Collected pool fees send 20% into a permissionless buyback-and-burn of the main platform token. After that token is locked, anyone can spend the pending OKB, buy the main token on its 1% pool, and burn the bought tokens. That path ties platform growth to real trading volume over time. Main Platform Token: Unset (no official token deployed). Until an official token is locked, the 20% share waits in pendingBuybackOKB and executeBuybackAndBurn stays closed.
            </p>
          </Section>

          <Section id="builders" title="How We Support Builders & Creators">
            <p>
              Creators keep a 70% lifetime share of collected trading fees. That share is paid from pool volume after trades happen, so a builder can fund real development from ongoing market activity while the token supply stays in the locked Uniswap V3 position.
            </p>
            <p>
              Fee collection is self-serve. On the Earn tab, a creator or custom fee recipient can collect pool fees from the locked position, then claim the accrued 70% share as OKB with one transaction. The claimable balance is read from FeeRouter and shown on that same tab.
            </p>
            <p>
              Every launch uses the same standardized zero-honeypot verified ERC-20 and Uniswap V3 pool mechanics from block 1. Supply is fixed at 1,000,000,000. The token has no mint, no pause, and no transfer tax. Optional tax is capped and immutable. The LP NFT is locked permanently. Those rules keep the market open for buyers and sellers from the first block.
            </p>
            <p>The items below are Planned. They are not live in the current app.</p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <span className="mr-2 rounded border border-line px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-mute">Planned</span>
                Featured verified builder launches.
              </li>
              <li>
                <span className="mr-2 rounded border border-line px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-mute">Planned</span>
                Deeper analytics and developer tooling.
              </li>
              <li>
                <span className="mr-2 rounded border border-line px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-mute">Planned</span>
                X Layer app integrations.
              </li>
            </ul>
          </Section>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="panel rounded-2xl p-4">
      <h2 className="mb-2 font-display text-lg font-semibold">{title}</h2>
      <div className="space-y-2 text-sm leading-6 text-ink">{children}</div>
    </section>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded border border-line bg-raised px-3 py-2">
      <div className="min-w-0">
        <div className="text-xs text-mute">{label}</div>
        <div className="tabular break-all text-sm">{value}</div>
      </div>
      <CopyButton value={value} />
    </div>
  );
}

function ContractRow({ label, value, sourcify = false }: { label: string; value: string; sourcify?: boolean }) {
  const explorer = explorerAddressUrl("mainnet", value);
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded border border-line bg-raised px-3 py-2">
      <div className="min-w-0">
        <div className="text-xs text-mute">{label}</div>
        <div className="tabular break-all text-sm">{value}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs">
          <a className="text-cobalt hover:underline" href={explorer} target="_blank" rel="noopener noreferrer">
            Explorer
          </a>
          {sourcify ? (
            <a
              className="inline-flex items-center gap-1 text-cobalt hover:underline"
              href={`https://repo.sourcify.dev/196/${value}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ShieldIcon />
              Sourcify Verified
            </a>
          ) : null}
        </div>
      </div>
      <CopyButton value={value} />
    </div>
  );
}

function CopyBlock({ value }: { value: string }) {
  return (
    <div className="rounded border border-line bg-raised p-3">
      <div className="mb-2 flex justify-end">
        <CopyButton value={value} />
      </div>
      <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-all text-xs text-ink">{value}</pre>
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rounded border border-line px-2 py-1 text-xs text-mute"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
