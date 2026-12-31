"use client";

import { useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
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
  MULTICALL3,
  PLATFORM_TREASURY_ADDRESS,
  TAX_ROUTER_ADDRESS,
  mainTokenUnset,
} from "@/lib/config";
import { CHAINS } from "@/lib/chains";
import { QUOTE_ASSETS } from "@/lib/quotes";
import {
  AddressTile,
  Callout,
  CodeBlock,
  ContractDirectoryTable,
  DesktopToc,
  MobileToc,
  SectionCard,
  type TocItem,
  type VerifiedContract,
} from "./DocsComponents";

const TOC_ITEMS: TocItem[] = [
  { id: "quick-start", label: "Quick Start", group: "trader" },
  { id: "how-trading-works", label: "How Trading Works", group: "trader" },
  { id: "launching-a-token", label: "Launching a Token", group: "trader" },
  { id: "fee-structure", label: "Fee Structure", group: "protocol" },
  { id: "holder-dividends", label: "Holder Dividends", group: "protocol" },
  { id: "mainnet-contracts", label: "Mainnet 196 Contracts", group: "protocol" },
  { id: "sdk-cli-mcp", label: "SDK / CLI / MCP", group: "protocol" },
  { id: "security-verification", label: "Security & Verification", group: "protocol" },
];

const VERIFIED_CONTRACTS: VerifiedContract[] = [
  {
    name: "DirectLaunchFactory",
    role: "Deploys ERC-20 tokens, initializes Uniswap V3 1% pools, and locks LP NFTs.",
    address: LAUNCHPAD_ADDRESS,
  },
  {
    name: "FeeRouter",
    role: "Splits collected pool and tax fees 70/10/20 with pull-based creator claims and automatic treasury sweeps.",
    address: FEE_ROUTER_ADDRESS,
  },
  {
    name: "LpLocker",
    role: "Holds Uniswap V3 LP NFTs permanently with zero withdraw or transfer path.",
    address: LP_LOCKER_ADDRESS,
  },
  {
    name: "TaxRouter",
    role: "Collects optional immutable launch tax (0%–5%) on OKPad-routed swaps.",
    address: TAX_ROUTER_ADDRESS,
  },
  {
    name: "HolderDividendFactory",
    role: "Predicts and deploys deterministic HolderDividendPool clones per token.",
    address: HOLDER_DIVIDEND_FACTORY_ADDRESS,
  },
  {
    name: "HolderDividendPool (impl)",
    role: "Minimal-proxy implementation distributing the 70% fee share to holders.",
    address: HOLDER_DIVIDEND_POOL_IMPLEMENTATION,
  },
];

const SDK_SNIPPET = [
  "import {",
  "  XLAYER_MAINNET_ADDRESSES,",
  "  splitProtocolFee,",
  "  encodeLaunchQuotedCall,",
  "  getProtocolSnapshot,",
  "} from \"@okpad/sdk\";",
  "",
  "// 1. Read live X Layer Mainnet (196) protocol state",
  "const snapshot = await getProtocolSnapshot();",
  "console.log(\"Tokens launched:\", snapshot.tokenCount);",
  "",
  "// 2. Preview exact 70 / 10 / 20 fee split (matches FeeRouter on-chain)",
  "const split = splitProtocolFee(1_000_000_000_000_000_000n);",
  "",
  "// 3. Build unsigned launchQuoted calldata (0.01 OKB fee + 0.005 OKB creator buy)",
  "const tx = encodeLaunchQuotedCall({",
  "  name: \"My Token\",",
  "  symbol: \"MTK\",",
  "  metadataURI: \"ipfs://...\",",
  "  preset: 0, // 32 OKB starting market cap",
  "  salt: \"0x\" + \"01\".repeat(32),",
  "  quote: XLAYER_MAINNET_ADDRESSES.WOKB,",
  "  extraTaxBps: 0,",
  "  initialOkbBuyWei: 5_000_000_000_000_000n,",
  "});",
].join("\n");

const CLI_SNIPPET = [
  "# Install & build the read-only developer CLI",
  "cd cli && npm ci && npm run build && npm link",
  "",
  "# Inspect live X Layer Mainnet 196 state (every command supports --json)",
  "okpad tokens --limit 10 --json",
  "okpad fee-router --json",
  "okpad dividends 0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03 --json",
  "",
  "# Dry-run launch calldata (never signs or broadcasts)",
  "okpad launch --dry-run --name \"My Token\" --symbol \"MTK\" --preset 0 --json",
].join("\n");

const MCP_SNIPPET = [
  "{",
  "  \"mcpServers\": {",
  "    \"okpad\": {",
  "      \"command\": \"node\",",
  "      \"args\": [\"/absolute/path/to/okpad/mcp/dist/index.js\"],",
  "      \"env\": {",
  "        \"OKPAD_RPC_URL\": \"https://rpc.xlayer.tech\"",
  "      }",
  "    }",
  "  }",
  "}",
].join("\n");

const ABI_SIGNATURES = [
  "launchQuoted(string name, string symbol, string metadataURI, address feeRecipient, uint8 preset, bytes32 salt, uint256 minTokensOut, address quote, uint16 extraTaxBps, uint256 quoteBuyAmount)",
  "collectFees(uint256 tokenId)",
  "claimCreatorFees()",
  "claimTreasuryFees()",
  "setAndLockMainToken(address mainToken)",
  "pokeBuyback()",
  "convertQuoteToBuyback(address quote)",
].join("\n");

export default function DocsPage() {
  const [showQuotes, setShowQuotes] = useState(false);

  return (
    <div data-docs-page="" className="min-h-screen bg-[#06080B] text-ink">
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06080B]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/" className="flex items-center gap-2 font-display sm:gap-2.5 text-lg font-semibold text-ink">
              <BrandMark size={28} />
              <span>{APP_NAME}</span>
            </Link>
            <span aria-hidden="true" className="text-lg font-light text-white/25">/</span>
            <span className="font-display text-lg text-mute">Docs</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={APP_X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden px-2 py-1.5 text-xs font-medium text-mute transition-colors hover:text-ink sm:inline-flex"
            >
              {APP_X_HANDLE} &#8599;
            </a>
            <div className="flex [&>a]:border-0 [&>a]:bg-transparent [&>a]:text-mute [&>a:hover]:text-ink">
              <GithubStarButton />
            </div>
            <Link
              href="/"
              className="rounded-lg bg-cta px-3.5 py-1.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 border-b border-white/[0.08] pb-8 pt-2 sm:mb-10 sm:pb-10 sm:pt-4">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {APP_NAME} Documentation
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-mute sm:text-base">
            Direct-to-Uniswap V3 token launches on X Layer with permanently locked liquidity, 1-tx native OKB
            swaps, transparent 70/10/20 fee routing, and verified open-source contracts.
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-y-3 text-xs text-mute sm:flex sm:flex-wrap sm:items-center sm:gap-y-2 sm:text-sm">
            {[
              ["Chain ID", "196"],
              ["Fixed Supply", "1,000,000,000"],
              ["Fee Split", "70 / 10 / 20"],
              ["Quote Pairs", QUOTE_ASSETS.length + " Verified"],
            ].map(([label, value], index) => (
              <div
                key={label}
                className={
                  "flex flex-wrap items-baseline gap-x-1.5 sm:pr-4 " +
                  (index % 2 === 1
                    ? "border-l border-white/[0.12] pl-3 sm:pl-4"
                    : index > 0
                      ? "sm:border-l sm:border-white/[0.12] sm:pl-4"
                      : "")
                }
              >
                <dt>{label}</dt>
                <dd className="font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="mb-5 lg:hidden">
          <MobileToc items={TOC_ITEMS} />
        </div>

        <div className="grid gap-6 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-12">
          <DesktopToc
            items={TOC_ITEMS}
            siteUrl={APP_SITE_URL}
            xUrl={APP_X_URL}
            xHandle={APP_X_HANDLE}
            githubUrl={APP_GITHUB_URL}
          />

          <article className="min-w-0">
            <SectionCard
              id="quick-start"
              title="Quick Start"
              subtitle="Get connected to X Layer Mainnet 196 and start trading or launching in under a minute."
            >
              <ol className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[1.25rem_11rem_minmax(0,1fr)]">
                  <span className="text-sm leading-6 text-mute">1</span>
                  <h3 className="font-display text-sm font-semibold leading-6 text-ink">Connect a Wallet</h3>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                      Use OKX Wallet, MetaMask, Rabby, or any EVM wallet. Click Connect in the top bar of{" "}
                      <a
                        href={APP_SITE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-ink underline decoration-white/30 underline-offset-4 hover:decoration-white"
                      >
                        okpad.family
                      </a>
                      .
                  </p>
                </li>
                <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[1.25rem_11rem_minmax(0,1fr)]">
                  <span className="text-sm leading-6 text-mute">2</span>
                  <h3 className="font-display text-sm font-semibold leading-6 text-ink">Switch to X Layer</h3>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                      The app switches your wallet automatically to X Layer Mainnet (Chain ID 196). Keep a small
                      amount of OKB for fast, low-cost gas.
                  </p>
                </li>
                <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[1.25rem_11rem_minmax(0,1fr)]">
                  <span className="text-sm leading-6 text-mute">3</span>
                  <h3 className="font-display text-sm font-semibold leading-6 text-ink">Trade or Launch</h3>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                      Buy and sell any live token with native OKB in one transaction, or deploy your own token into a
                      locked Uniswap V3 pool for {LAUNCH_FEE_OKB} OKB.
                  </p>
                </li>
              </ol>

              <div className="border-t border-white/[0.06]">
                <AddressTile label="X Layer Mainnet RPC" value={CHAINS.mainnet.rpcUrl} />
                <AddressTile
                  label="Fallback RPC"
                  value={CHAINS.mainnet.fallbackRpcUrl || "https://xlayerrpc.okx.com"}
                />
                <AddressTile label="Chain ID · Gas Token" value="196 · OKB (18 decimals)" />
                <AddressTile
                  label="OKLink X Layer Explorer"
                  value="https://www.oklink.com/xlayer"
                  href="https://www.oklink.com/xlayer"
                />
              </div>
            </SectionCard>

            <SectionCard
              id="how-trading-works"
              title="How Trading Works"
              subtitle="Every token on OKPad trades on real Uniswap V3 liquidity from block one — no bonding curves, no migration delays."
            >
              <div className="space-y-6">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Uniswap V3 Liquidity Pools</h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    Every launch opens directly on a Uniswap V3 1% fee-tier pool. Because there is no bonding curve
                    or graduation step, liquidity is live and tradable on Uniswap V3 from the very first block.
                  </p>
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Permanently Locked LP</h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    All 1,000,000,000 tokens are deposited as single-sided liquidity and the LP NFT is sent straight
                    to <code className="text-ink">LpLocker</code>. The contract has no withdraw, decrease, or transfer
                    function, so liquidity can never be pulled.
                  </p>
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">1-Tx Native OKB Swaps</h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    Standard buys spend native OKB in a single transaction directly through Uniswap V3{" "}
                    <code className="text-ink">SwapRouter02</code> — no manual WOKB wrapping step. Sells unwrap
                    automatically so native OKB lands back in your wallet.
                  </p>
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Live Quotes &amp; Multi-Hop</h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    Prices are quoted fresh from Uniswap V3 <code className="text-ink">QuoterV2</code> right before
                    execution. Stablecoin and xStock pairs can be traded with their quote asset directly or via OKB
                    multi-hop routing.
                  </p>
                </div>
              </div>
            </SectionCard>

            <SectionCard
              id="launching-a-token"
              title="Launching a Token"
              subtitle="Deploy a clean, zero-honeypot ERC-20 with permanent liquidity and ongoing creator fee rewards."
            >
              <ul className="list-disc space-y-3 pl-5 text-sm leading-6 text-ink/90 marker:text-mute">
                <li className="pl-1">
                  <span className="font-semibold text-ink">Simple flat launch fee:</span>{" "}
                  <span className="text-mute">
                    Launching costs <strong className="text-ink">{LAUNCH_FEE_OKB} OKB</strong> (sent to the platform
                    treasury). No OKB is required to seed the pool — single-sided liquidity starts at your chosen
                    market cap. You can optionally include an initial creator buy in the same transaction.
                  </span>
                </li>
                <li className="pl-1">
                  <span className="font-semibold text-ink">Starting market-cap presets:</span>{" "}
                  <span className="text-mute">
                    OKB pairs support <strong className="text-ink">32 OKB</strong> (default),{" "}
                    <strong className="text-ink">100 OKB</strong>, or <strong className="text-ink">200 OKB</strong>.
                    Stablecoin, major, and xStock pairs target roughly $3,000 from live on-chain pool prices.
                  </span>
                </li>
                <li className="pl-1">
                  <span className="font-semibold text-ink">Optional immutable creator tax (0%–5%):</span>{" "}
                  <span className="text-mute">
                    Standard launches have <strong className="text-ink">0% extra tax</strong> (only the 1% Uniswap V3
                    pool fee). Creators may optionally choose 1%–5% tax at launch. It is hard-capped at 5% (500 bps),
                    cannot be raised or edited later, and is collected by <code className="text-ink">TaxRouter</code>{" "}
                    on OKPad-routed swaps through the same 70/10/20 split.
                  </span>
                </li>
                <li className="pl-1">
                  <span className="font-semibold text-ink">Standardized ERC-20 guarantees:</span>{" "}
                  <span className="text-mute">
                    Fixed 1,000,000,000 supply. No mint function, no owner, no pause, no blacklist, and no hidden
                    transfer tax. Artwork and social links are restricted to <code className="text-ink">https://</code>{" "}
                    or <code className="text-ink">ipfs://</code>.
                  </span>
                </li>
              </ul>

              <div className="border-y border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setShowQuotes((prev) => !prev)}
                  aria-expanded={showQuotes}
                  className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm font-medium text-ink"
                >
                  <span>
                    Supported Quote Pairs ({QUOTE_ASSETS.length} verified assets: OKB, USDC, USDG, USDT0, xBTC, xETH,
                    xSOL &amp; xStocks)
                  </span>
                  <span className="shrink-0 text-ink underline decoration-white/25 underline-offset-4">
                    {showQuotes ? "Hide list" : "View all"}
                  </span>
                </button>
                {showQuotes ? (
                  <div className="grid border-t border-white/[0.06]">
                    {QUOTE_ASSETS.map((asset) => (
                      <AddressTile
                        key={asset.id}
                        label={asset.symbol + " · " + asset.decimals + " decimals"}
                        value={asset.address}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </SectionCard>

            <SectionCard
              id="fee-structure"
              title="Fee Structure (70 / 10 / 20)"
              subtitle="Every collected Uniswap V3 pool fee and optional launch tax is split transparently on-chain by FeeRouter."
            >
              <div className="py-1">
                <FeeSplitBar />
              </div>

              <div className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[2.5rem_8.5rem_minmax(0,1fr)]">
                  <div className="tabular text-sm font-semibold leading-6 text-ink">70%</div>
                  <div className="text-sm font-semibold leading-6 text-ink">Creator or Holders</div>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                    Sent to the creator&apos;s fee recipient wallet (claimable anytime via{" "}
                    <code className="text-ink">claimCreatorFees</code>) — or 100% of this 70% share routes to token
                    holders when Holder Dividends is enabled at launch.
                  </p>
                </div>
                <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[2.5rem_8.5rem_minmax(0,1fr)]">
                  <div className="tabular text-sm font-semibold leading-6 text-ink">10%</div>
                  <div className="text-sm font-semibold leading-6 text-ink">Platform Treasury</div>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                    Supports protocol infrastructure, RPC reliability, and ongoing X Layer development. Sent to
                    the platform treasury automatically by the payout bot. Anyone can trigger{" "}
                    <code className="text-ink">claimTreasuryFees()</code> or{" "}
                    <code className="text-ink">claimTreasuryFeesQuote()</code>, and the funds always go to the
                    platform treasury.
                  </p>
                </div>
                <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 py-4 sm:grid-cols-[2.5rem_8.5rem_minmax(0,1fr)]">
                  <div className="tabular text-sm font-semibold leading-6 text-ink">20%</div>
                  <div className="text-sm font-semibold leading-6 text-ink">Buyback Reserve</div>
                  <p className="col-start-2 text-sm leading-6 text-mute sm:col-start-3">
                    Accumulates in <code className="text-ink">pendingBuybackOKB</code>. Once the Main Platform Token is locked,
                    anyone can trigger a paced buyback with <code className="text-ink">pokeBuyback()</code>. The bought tokens
                    are sent to the dead address{" "}
                    <code className="text-ink">0x000000000000000000000000000000000000dEaD</code>. Other quote assets are converted to OKB
                    with <code className="text-ink">convertQuoteToBuyback()</code>, and reserves are also held in{" "}
                    <code className="text-ink">pendingBuybackQuote</code>.
                  </p>
                </div>
              </div>

              <Callout title="Main Platform Token Status: Unset">
                {mainTokenUnset(MAIN_TOKEN_ADDRESS)
                  ? "No official Main Platform Token is deployed yet. Until the owner locks an official token with setAndLockMainToken, the 20% buyback reserve accumulates safely on-chain in pendingBuybackOKB and automatic buyback and burn remains closed until locked."
                  : "Main Platform Token locked at " + MAIN_TOKEN_ADDRESS + "."}
              </Callout>
            </SectionCard>

            <SectionCard
              id="holder-dividends"
              title="Holder Dividends"
              subtitle="A clean, binary switch at launch: route the 70% fee share to the creator, or 100% of it directly to token holders."
            >
              <div className="space-y-6">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Creator Fee Mode <span className="font-normal text-mute">— Toggle OFF (Default)</span></h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    The full 70% creator share accrues to the launch creator (or custom fee recipient wallet set at
                    launch) inside <code className="text-ink">FeeRouter</code>, claimable anytime on the Earn tab.
                  </p>
                </div>

                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Holder Dividends Mode <span className="font-normal text-mute">— Toggle ON</span></h3>
                  <p className="mt-1.5 text-sm leading-6 text-mute">
                    The token&apos;s fee recipient is set permanently to its deterministic{" "}
                    <code className="text-ink">HolderDividendPool</code> address from{" "}
                    <code className="text-ink">HolderDividendFactory</code>. Every collected fee routes 100% of the
                    70% creator share to everyone holding the token. Holders earn automatically just by
                    holding, with no staking. Rewards are paid in rounds based on how much and how long you
                    hold; selling everything before a round closes forfeits that round.
                  </p>
                </div>
              </div>

              <Callout title="Immutable Once Launched">
                Because the fee recipient is written at token deployment, traders can verify directly on-chain whether
                a token routes its 70% fee share to a <code className="text-ink">HolderDividendPool</code>. Rewards
                are non-custodial and all round math runs on-chain: holders earn automatically just by holding the
                token, payouts are sent automatically to eligible wallets when rounds close, and any holder can always
                call <code className="text-ink">claim()</code> directly on-chain as a fallback.
              </Callout>

              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-ink">How dividends are paid out</h3>
                <p className="mt-1.5 text-sm leading-6 text-mute">
                  On V1.5 pools, there is no staking required. Rewards are paid in rounds based on how much you hold
                  and how long you hold it since the previous round, with all math computed on-chain. Selling
                  everything before a round closes forfeits that round&apos;s share to the remaining holders; partial
                  sells keep the weight you already earned. There is no minimum balance or minimum holding time, and
                  the creator counts like any other holder.
                </p>
                <p className="mt-2.5 text-sm leading-6 text-mute">
                  Rounds close once roughly $1.50 in fees has accrued, and payouts are sent automatically to holder
                  wallets (individual shares under roughly $0.15 carry over until they reach the payout threshold).
                  You can also call <code className="text-ink">claim()</code> yourself at any time. If a wallet
                  cannot receive an automatic payout, that payout stays claimable on-chain for 90 days before
                  returning to the pot. The token&apos;s own Uniswap V3 pool,
                  protocol contracts, and burn addresses are excluded; other contracts such as multisigs, lockers,
                  and smart wallets count as holders. Legacy V1.4 pools used staking with immediate distribution at
                  sync time.
                </p>
              </div>
            </SectionCard>

            <SectionCard
              id="mainnet-contracts"
              title="Mainnet 196 Contracts"
              subtitle="All 6 core OKPad contracts are live on X Layer Mainnet (Chain ID 196) and source-verified on Sourcify."
            >
              <ContractDirectoryTable contracts={VERIFIED_CONTRACTS} />

              <div className="pt-2">
                <h3 className="mb-3 font-display text-base font-semibold text-ink">
                  Treasury, Uniswap V3 &amp; Reference Addresses
                </h3>
                <div className="border-t border-white/[0.06]">
                  <AddressTile
                    label="Platform Treasury"
                    value={PLATFORM_TREASURY_ADDRESS}
                    href={"https://www.oklink.com/xlayer/address/" + PLATFORM_TREASURY_ADDRESS}
                  />
                  <AddressTile
                    label="Mainnet WOKB"
                    value={CHAINS.mainnet.wokb || ""}
                    href={"https://www.oklink.com/xlayer/address/" + (CHAINS.mainnet.wokb || "")}
                  />
                  <AddressTile
                    label="UniswapV3Factory"
                    value={CHAINS.mainnet.v3Factory || ""}
                    href={"https://www.oklink.com/xlayer/address/" + (CHAINS.mainnet.v3Factory || "")}
                  />
                  <AddressTile
                    label="NonfungiblePositionManager"
                    value={CHAINS.mainnet.positionManager || ""}
                    href={"https://www.oklink.com/xlayer/address/" + (CHAINS.mainnet.positionManager || "")}
                  />
                  <AddressTile
                    label="SwapRouter02"
                    value={CHAINS.mainnet.swapRouter02 || ""}
                    href={"https://www.oklink.com/xlayer/address/" + (CHAINS.mainnet.swapRouter02 || "")}
                  />
                  <AddressTile
                    label="QuoterV2"
                    value={CHAINS.mainnet.quoterV2 || ""}
                    href={"https://www.oklink.com/xlayer/address/" + (CHAINS.mainnet.quoterV2 || "")}
                  />
                  <AddressTile
                    label="Multicall3"
                    value={MULTICALL3}
                    href={"https://www.oklink.com/xlayer/address/" + MULTICALL3}
                  />
                </div>
              </div>
            </SectionCard>

            <SectionCard
              id="sdk-cli-mcp"
              title="SDK / CLI / MCP"
              subtitle="Build integrations, read live X Layer state, or connect AI agents. @okpad/sdk, @okpad/cli, and @okpad/mcp are not on npm — build from source."
            >
              <CodeBlock title="@okpad/sdk — TypeScript SDK" language="ts" code={SDK_SNIPPET} />
              <CodeBlock title="@okpad/cli — Read-Only Developer CLI" language="bash" code={CLI_SNIPPET} />
              <CodeBlock title="@okpad/mcp — Agent MCP Server Config (stdio JSON-RPC 2.0)" language="json" code={MCP_SNIPPET} />
              <CodeBlock title="Core Contract Signatures" language="solidity" code={ABI_SIGNATURES} />
            </SectionCard>

            <SectionCard
              id="security-verification"
              title="Security & Verification"
              subtitle="Non-custodial architecture backed by automated CI checks, static analysis, and daily live Mainnet 196 verification."
            >
              <div className="space-y-6">
                <Callout title="Audit Status">
                  There has been no independent third-party audit yet. Contract reviews in this repository are internal engineering reviews and automated tests.
                </Callout>

                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Contract Properties</h3>
                  <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-6 text-mute">
                    <li>Zero wallet custody — every trade, launch, and claim is signed by your wallet.</li>
                    <li>LP NFTs are locked permanently in <code className="text-ink">LpLocker</code> with no rescue or withdraw path.</li>
                    <li>Fee claims use pull payments so a reverting recipient can never block fee collection.</li>
                    <li>Tokens have no mint, pause, owner, blacklist, or mutable transfer tax.</li>
                  </ul>
                </div>

                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-ink">Continuous Public Proofs</h3>
                  <p className="mt-2 text-sm leading-6 text-mute">
                    Every push and pull request runs automated Foundry tests, Slither static analysis, ABI parity
                    checks, and a read-only Mainnet 196 verifier against live X Layer RPCs.
                  </p>
                  <div className="mt-3 flex flex-col gap-2">
                    <a
                      href={APP_GITHUB_URL + "/actions/workflows/ci.yml"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-between gap-3 border-b border-white/[0.06] py-2.5 text-sm text-ink transition-colors hover:underline underline-offset-4"
                    >
                      <span>CI Workflow — Foundry, SDK &amp; Web</span>
                      <span>&#8599;</span>
                    </a>
                    <a
                      href={APP_GITHUB_URL + "/actions/workflows/security.yml"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-between gap-3 border-b border-white/[0.06] py-2.5 text-sm text-ink transition-colors hover:underline underline-offset-4"
                    >
                      <span>Security Workflow — Slither, Fuzz &amp; Live Mainnet 196 Verifier</span>
                      <span>&#8599;</span>
                    </a>
                  </div>
                </div>
              </div>
            </SectionCard>
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
