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
  TEST_LP_NFT_ID,
  TEST_POOL_ADDRESS,
  TEST_TOKEN_ADDRESS,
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
    role: "Splits collected pool and tax fees 70/10/20 with pull-based claims.",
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
  "okpad dividends 0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F --json",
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
  "executeBuybackAndBurn(uint256 minTokensOut)",
].join("\n");

export default function DocsPage() {
  const [showQuotes, setShowQuotes] = useState(false);

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5 font-display text-lg font-semibold text-ink">
              <BrandMark size={28} />
              <span>{APP_NAME}</span>
            </Link>
            <span className="rounded-md border border-emerald/30 bg-emerald/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald">
              Docs
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={APP_X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-medium text-mute transition-colors hover:border-emerald/40 hover:text-emerald sm:inline-flex"
            >
              {APP_X_HANDLE} &#8599;
            </a>
            <GithubStarButton />
            <Link
              href="/"
              className="rounded-lg bg-cta px-3.5 py-1.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="panel mb-6 rounded-2xl p-5 sm:p-8">
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald">
            X Layer Mainnet 196 &middot; Trader &amp; Developer Hub
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl">
            {APP_NAME} Documentation
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-mute sm:text-base">
            Direct-to-Uniswap V3 token launches on X Layer with permanently locked liquidity, 1-tx native OKB
            swaps, transparent 70/10/20 fee routing, and verified open-source contracts.
          </p>
          <div className="mt-5 flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg border border-line bg-raised px-3 py-1.5 font-medium text-ink">
              Chain ID <span className="tabular text-emerald">196</span>
            </span>
            <span className="rounded-lg border border-line bg-raised px-3 py-1.5 font-medium text-ink">
              Fixed Supply <span className="tabular text-emerald">1,000,000,000</span>
            </span>
            <span className="rounded-lg border border-line bg-raised px-3 py-1.5 font-medium text-ink">
              Fee Split <span className="tabular text-emerald">70 / 10 / 20</span>
            </span>
            <span className="rounded-lg border border-line bg-raised px-3 py-1.5 font-medium text-ink">
              Quote Pairs <span className="tabular text-emerald">{QUOTE_ASSETS.length} Verified</span>
            </span>
          </div>
        </div>

        <div className="mb-5 lg:hidden">
          <MobileToc items={TOC_ITEMS} />
        </div>

        <div className="grid gap-6 lg:grid-cols-[248px_minmax(0,1fr)]">
          <DesktopToc
            items={TOC_ITEMS}
            siteUrl={APP_SITE_URL}
            xUrl={APP_X_URL}
            xHandle={APP_X_HANDLE}
            githubUrl={APP_GITHUB_URL}
          />

          <article className="min-w-0 space-y-6">
            <SectionCard
              id="quick-start"
              eyebrow="01 · Trader Guide"
              title="Quick Start"
              subtitle="Get connected to X Layer Mainnet 196 and start trading or launching in under a minute."
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="text-xs font-semibold text-emerald">Step 1</div>
                  <div className="mt-1 font-display text-sm font-semibold text-ink">Connect a Wallet</div>
                  <p className="mt-1 text-xs leading-relaxed text-mute">
                    Use OKX Wallet, MetaMask, Rabby, or any EVM wallet. Click Connect in the top bar of{" "}
                    <a
                      href={APP_SITE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald hover:underline"
                    >
                      okpad.family
                    </a>
                    .
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="text-xs font-semibold text-emerald">Step 2</div>
                  <div className="mt-1 font-display text-sm font-semibold text-ink">Switch to X Layer</div>
                  <p className="mt-1 text-xs leading-relaxed text-mute">
                    The app switches your wallet automatically to X Layer Mainnet (Chain ID 196). Keep a small
                    amount of OKB for fast, low-cost gas.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="text-xs font-semibold text-emerald">Step 3</div>
                  <div className="mt-1 font-display text-sm font-semibold text-ink">Trade or Launch</div>
                  <p className="mt-1 text-xs leading-relaxed text-mute">
                    Buy and sell any live token with native OKB in one transaction, or deploy your own token into a
                    locked Uniswap V3 pool for {LAUNCH_FEE_OKB} OKB.
                  </p>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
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
              eyebrow="02 · Trader Guide"
              title="How Trading Works"
              subtitle="Every token on OKPad trades on real Uniswap V3 liquidity from block one — no bonding curves, no migration delays."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">Direct Uniswap V3 Pools</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Every launch opens directly on a Uniswap V3 1% fee-tier pool. Because there is no bonding curve
                    or graduation step, liquidity is live and tradable on Uniswap V3 from the very first block.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">Permanently Locked LP</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    All 1,000,000,000 tokens are deposited as single-sided liquidity and the LP NFT is sent straight
                    to <code className="text-ink">LpLocker</code>. The contract has no withdraw, decrease, or transfer
                    function, so liquidity can never be pulled.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">1-Tx Native OKB Swaps</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Standard buys spend native OKB in a single transaction directly through Uniswap V3{" "}
                    <code className="text-ink">SwapRouter02</code> — no manual WOKB wrapping step. Sells unwrap
                    automatically so native OKB lands back in your wallet.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">Live Quotes &amp; Multi-Hop</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Prices are quoted fresh from Uniswap V3 <code className="text-ink">QuoterV2</code> right before
                    execution. Stablecoin and xStock pairs can be traded with their quote asset directly or via OKB
                    multi-hop routing.
                  </p>
                </div>
              </div>
            </SectionCard>

            <SectionCard
              id="launching-a-token"
              eyebrow="03 · Creator Guide"
              title="Launching a Token"
              subtitle="Deploy a clean, zero-honeypot ERC-20 with permanent liquidity and ongoing creator fee rewards."
            >
              <ul className="space-y-2.5 text-sm text-ink/90">
                <li className="rounded-xl border border-line bg-raised/50 px-4 py-3">
                  <span className="font-semibold text-ink">Simple flat launch fee:</span>{" "}
                  <span className="text-mute">
                    Launching costs <strong className="text-ink">{LAUNCH_FEE_OKB} OKB</strong> (sent to the platform
                    treasury). No OKB is required to seed the pool — single-sided liquidity starts at your chosen
                    market cap. You can optionally include an initial creator buy in the same transaction.
                  </span>
                </li>
                <li className="rounded-xl border border-line bg-raised/50 px-4 py-3">
                  <span className="font-semibold text-ink">Starting market-cap presets:</span>{" "}
                  <span className="text-mute">
                    OKB pairs support <strong className="text-ink">32 OKB</strong> (default),{" "}
                    <strong className="text-ink">100 OKB</strong>, or <strong className="text-ink">200 OKB</strong>.
                    Stablecoin, major, and xStock pairs target roughly $3,000 from live on-chain pool prices.
                  </span>
                </li>
                <li className="rounded-xl border border-line bg-raised/50 px-4 py-3">
                  <span className="font-semibold text-ink">Optional immutable creator tax (0%–5%):</span>{" "}
                  <span className="text-mute">
                    Standard launches have <strong className="text-ink">0% extra tax</strong> (only the 1% Uniswap V3
                    pool fee). Creators may optionally choose 1%–5% tax at launch. It is hard-capped at 5% (500 bps),
                    cannot be raised or edited later, and is collected by <code className="text-ink">TaxRouter</code>{" "}
                    on OKPad-routed swaps through the same 70/10/20 split.
                  </span>
                </li>
                <li className="rounded-xl border border-line bg-raised/50 px-4 py-3">
                  <span className="font-semibold text-ink">Standardized ERC-20 guarantees:</span>{" "}
                  <span className="text-mute">
                    Fixed 1,000,000,000 supply. No mint function, no owner, no pause, no blacklist, and no hidden
                    transfer tax. Artwork and social links are restricted to <code className="text-ink">https://</code>{" "}
                    or <code className="text-ink">ipfs://</code>.
                  </span>
                </li>
              </ul>

              <div className="rounded-xl border border-line bg-raised/40">
                <button
                  type="button"
                  onClick={() => setShowQuotes((prev) => !prev)}
                  aria-expanded={showQuotes}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-medium text-ink"
                >
                  <span>
                    Supported Quote Pairs ({QUOTE_ASSETS.length} verified assets: OKB, USDC, USDG, USDT0, xBTC, xETH,
                    xSOL &amp; xStocks)
                  </span>
                  <span className="rounded-md border border-line bg-card px-2 py-0.5 text-emerald">
                    {showQuotes ? "Hide list" : "View all"}
                  </span>
                </button>
                {showQuotes ? (
                  <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2">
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
              eyebrow="04 · Protocol Economics"
              title="Fee Structure (70 / 10 / 20)"
              subtitle="Every collected Uniswap V3 pool fee and optional launch tax is split transparently on-chain by FeeRouter."
            >
              <div className="rounded-xl border border-line bg-raised/60 p-4">
                <FeeSplitBar />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald/30 bg-emerald/[0.05] p-4">
                  <div className="tabular font-display text-2xl font-bold text-emerald">70%</div>
                  <div className="mt-1 text-sm font-semibold text-ink">Creator or Holders</div>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Sent to the creator&apos;s fee recipient wallet (claimable anytime via{" "}
                    <code className="text-ink">claimCreatorFees</code>) — or 100% of this 70% share routes to token
                    holders when Holder Dividends is enabled at launch.
                  </p>
                </div>

                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="tabular font-display text-2xl font-bold text-ink">10%</div>
                  <div className="mt-1 text-sm font-semibold text-ink">Platform Treasury</div>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Supports protocol infrastructure, RPC reliability, and ongoing X Layer development. Claimed via
                    pull-based <code className="text-ink">claimTreasuryFees</code>.
                  </p>
                </div>

                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="tabular font-display text-2xl font-bold text-ink">20%</div>
                  <div className="mt-1 text-sm font-semibold text-ink">Buyback Reserve</div>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    Accumulates in <code className="text-ink">pendingBuybackOKB</code> to permissionlessly buy back
                    and burn the Main Platform Token once deployed and locked on-chain.
                  </p>
                </div>
              </div>

              <Callout title="Main Platform Token Status: Unset" tone="emerald">
                {mainTokenUnset(MAIN_TOKEN_ADDRESS)
                  ? "No official Main Platform Token is deployed yet. Until the owner locks an official token with setAndLockMainToken, the 20% buyback reserve accumulates safely on-chain in pendingBuybackOKB and executeBuybackAndBurn remains closed."
                  : "Main Platform Token locked at " + MAIN_TOKEN_ADDRESS + "."}
              </Callout>
            </SectionCard>

            <SectionCard
              id="holder-dividends"
              eyebrow="05 · Creator & Holder Alignment"
              title="Holder Dividends"
              subtitle="A clean, binary switch at launch: route the 70% fee share to the creator, or 100% of it directly to token holders."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-mute">Toggle OFF (Default)</div>
                  <h3 className="mt-1 font-display text-base font-semibold text-ink">Creator Fee Mode</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    The full 70% creator share accrues to the launch creator (or custom fee recipient wallet set at
                    launch) inside <code className="text-ink">FeeRouter</code>, claimable anytime on the Earn tab.
                  </p>
                </div>

                <div className="rounded-xl border border-emerald/35 bg-emerald/[0.06] p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-emerald">Toggle ON</div>
                  <h3 className="mt-1 font-display text-base font-semibold text-ink">Holder Dividends Mode</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-mute">
                    The token&apos;s fee recipient is set permanently to its deterministic{" "}
                    <code className="text-ink">HolderDividendPool</code> address from{" "}
                    <code className="text-ink">HolderDividendFactory</code>. Every collected fee routes 100% of the
                    70% creator share to participating holders on-chain.
                  </p>
                </div>
              </div>

              <Callout title="Immutable Once Launched">
                Because the fee recipient is written at token deployment, traders can verify directly on-chain whether
                a token routes its 70% fee share to a <code className="text-ink">HolderDividendPool</code>. Rewards
                are non-custodial and pull-based: holders claim their share directly from the pool contract.
              </Callout>
            </SectionCard>

            <SectionCard
              id="mainnet-contracts"
              eyebrow="06 · Live Deployment"
              title="Mainnet 196 Contracts"
              subtitle="All 6 core OKPad contracts are live on X Layer Mainnet (Chain ID 196) and source-verified on Sourcify."
            >
              <ContractDirectoryTable contracts={VERIFIED_CONTRACTS} />

              <div className="pt-2">
                <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-mute">
                  Treasury, Uniswap V3 &amp; Reference Addresses
                </h3>
                <div className="grid gap-2.5 sm:grid-cols-2">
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
                  <AddressTile
                    label={"Live Reference Token OKTEST (LP NFT #" + TEST_LP_NFT_ID.toString() + ")"}
                    value={TEST_TOKEN_ADDRESS}
                    href={"https://www.oklink.com/xlayer/address/" + TEST_TOKEN_ADDRESS}
                  />
                  <AddressTile
                    label="OKTEST Uniswap V3 Pool"
                    value={TEST_POOL_ADDRESS}
                    href={"https://www.oklink.com/xlayer/address/" + TEST_POOL_ADDRESS}
                  />
                </div>
              </div>
            </SectionCard>

            <SectionCard
              id="sdk-cli-mcp"
              eyebrow="07 · Developer Quickstart"
              title="SDK / CLI / MCP"
              subtitle="Build integrations, read live X Layer state, or connect AI agents with unsigned calldata builders."
            >
              <CodeBlock title="@okpad/sdk — TypeScript SDK" language="ts" code={SDK_SNIPPET} />
              <CodeBlock title="@okpad/cli — Read-Only Developer CLI" language="bash" code={CLI_SNIPPET} />
              <CodeBlock title="@okpad/mcp — Agent MCP Server Config (stdio JSON-RPC 2.0)" language="json" code={MCP_SNIPPET} />
              <CodeBlock title="Core Contract Signatures" language="solidity" code={ABI_SIGNATURES} />
            </SectionCard>

            <SectionCard
              id="security-verification"
              eyebrow="08 · Audits & Live Proofs"
              title="Security & Verification"
              subtitle="Non-custodial architecture backed by automated CI checks, static analysis, and daily live Mainnet 196 verification."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">Non-Custodial Guarantees</h3>
                  <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-mute">
                    <li>Zero wallet custody — every trade, launch, and claim is signed by your wallet.</li>
                    <li>LP NFTs are locked permanently in <code className="text-ink">LpLocker</code> with no rescue or withdraw path.</li>
                    <li>Fee claims use pull payments so a reverting recipient can never block fee collection.</li>
                    <li>Tokens have no mint, pause, owner, blacklist, or mutable transfer tax.</li>
                  </ul>
                </div>

                <div className="rounded-xl border border-line bg-raised/60 p-4">
                  <h3 className="font-display text-sm font-semibold text-ink">Continuous Public Proofs</h3>
                  <p className="mt-2 text-xs leading-relaxed text-mute">
                    Every push and pull request runs automated Foundry tests, Slither static analysis, ABI parity
                    checks, and a read-only Mainnet 196 verifier against live X Layer RPCs.
                  </p>
                  <div className="mt-3 flex flex-col gap-2">
                    <a
                      href={APP_GITHUB_URL + "/actions/workflows/ci.yml"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-between rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-emerald/40 hover:text-emerald"
                    >
                      <span>CI Workflow — Foundry 173 Tests, SDK &amp; Web</span>
                      <span>&#8599;</span>
                    </a>
                    <a
                      href={APP_GITHUB_URL + "/actions/workflows/security.yml"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-between rounded-lg border border-emerald/30 bg-emerald/10 px-3 py-2 text-xs font-medium text-emerald transition-colors hover:bg-emerald/20"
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
