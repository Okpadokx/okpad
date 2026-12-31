import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import {
  APP_DOMAIN,
  APP_GITHUB_URL,
  APP_NAME,
  APP_X_HANDLE,
  APP_X_URL,
  BPS_DENOMINATOR,
  BUILD_PAGE_ENABLED,
  BUYBACK_BPS,
  CREATOR_BPS,
  FEE_ROUTER_ADDRESS,
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  HOLDER_DIVIDEND_POOL_IMPLEMENTATION,
  LAUNCHPAD_ADDRESS,
  LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS,
  LAUNCH_FEE_OKB,
  LP_LOCKER_ADDRESS,
  MAIN_TOKEN_ADDRESS,
  MULTICALL3,
  PLATFORM_TREASURY_ADDRESS,
  POOL_FEE,
  TAX_ROUTER_ADDRESS,
  TREASURY_BPS,
  mainTokenUnset,
} from "@/lib/config";
import { CHAINS } from "@/lib/chains";
import { PAIR_COINS } from "@/lib/pairCoins";
import { FIXED_QUOTE_ASSETS } from "@/lib/quotes";
import { CURRENT_SUITE, takesPairCoins, V1_5_SUITE } from "@/lib/suites";
import {
  AddressTile,
  CodeBlock,
  ContractDirectoryTable,
  DesktopToc,
  Facts,
  MobileToc,
  SectionCard,
  type TocItem,
  type VerifiedContract,
} from "./DocsComponents";

/** Off until the first OKPad coin is listed as a pair. */
const showPairCoins = PAIR_COINS.length > 0 && takesPairCoins(CURRENT_SUITE);

const TOC_ITEMS: TocItem[] = [
  { id: "real-site", label: "Check you're on the real site", group: "guide" },
  { id: "quick-start", label: "Launch a token", group: "guide" },
  { id: "costs", label: "What it costs", group: "guide" },
  { id: "creator-earnings", label: "How creators earn", group: "guide" },
  { id: "token-tax", label: "The optional tax", group: "guide" },
  { id: "holder-dividends", label: "Paying holders", group: "guide" },
  { id: "locked-liquidity", label: "What LP locked means", group: "guide" },
  { id: "how-trading-works", label: "Buying and selling", group: "guide" },
  ...(showPairCoins ? [{ id: "pair-coins", label: "Pairing with an OKPad coin", group: "guide" } as const] : []),
  { id: "security-verification", label: "Risks", group: "guide" },
  { id: "fee-structure", label: "Where fees go", group: "reference" },
  { id: "versions", label: "Contract versions", group: "reference" },
  { id: "mainnet-contracts", label: "Contract addresses", group: "reference" },
  { id: "sdk-cli-mcp", label: "For developers", group: "reference" },
];

const VERIFIED_CONTRACTS: VerifiedContract[] = [
  { name: "DirectLaunchFactory", role: "Creates each token and its Uniswap pool.", address: LAUNCHPAD_ADDRESS },
  { name: "LaunchpadTokenDeployer", role: "Deploys the token contract for the factory.", address: LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS },
  { name: "LpLocker", role: "Holds every pool position and collects its fees.", address: LP_LOCKER_ADDRESS },
  { name: "FeeRouter", role: "Splits the fees. Creators claim from here.", address: FEE_ROUTER_ADDRESS },
  { name: "TaxRouter", role: "Takes a token's tax on trades made through OKPad.", address: TAX_ROUTER_ADDRESS },
  { name: "HolderDividendFactory", role: "Creates a payout contract for tokens that pay holders.", address: HOLDER_DIVIDEND_FACTORY_ADDRESS },
  { name: "HolderDividendPool", role: "The template each payout contract is copied from.", address: HOLDER_DIVIDEND_POOL_IMPLEMENTATION },
];

const SDK_SNIPPET = `import {
  XLAYER_MAINNET_ADDRESSES,
  splitProtocolFee,
  encodeLaunchQuotedCall,
  getProtocolSnapshot,
} from "@okpad/sdk";

// Read the contracts on X Layer (chain 196)
const snapshot = await getProtocolSnapshot();
console.log("Tokens launched:", snapshot.tokenCount);

// The 70 / 10 / 20 split, with the same rounding as FeeRouter
const split = splitProtocolFee(1_000_000_000_000_000_000n);

// Unsigned launch call: launch fee plus a first buy of 0.005 OKB
const tx = encodeLaunchQuotedCall({
  name: "My Token",
  symbol: "MTK",
  metadataURI: "ipfs://...",
  preset: 0, // starts at a market cap of 32 OKB
  salt: \`0x\${"01".repeat(32)}\`,
  quote: XLAYER_MAINNET_ADDRESSES.WOKB,
  extraTaxBps: 0,
  initialOkbBuyWei: 5_000_000_000_000_000n,
});`;

const CLI_SNIPPET = `# Build it from the repository. It only reads, and never signs.
cd cli && npm ci && npm run build && npm link

okpad tokens --limit 10 --json
okpad fee-router --json
okpad dividends <token address> --json

# Prints the launch call without sending it
okpad launch --dry-run --name "My Token" --symbol "MTK" --preset 0 --json`;

const MCP_SNIPPET = `{
  "mcpServers": {
    "okpad": {
      "command": "node",
      "args": ["/absolute/path/to/okpad/mcp/dist/index.js"],
      "env": { "OKPAD_RPC_URL": "https://rpc.xlayer.tech" }
    }
  }
}`;

const pct = (bps: number) => `${(bps / BPS_DENOMINATOR) * 100}%`;
const poolFee = `${POOL_FEE / 10_000}%`;
const onV15 = CURRENT_SUITE.factory.toLowerCase() === V1_5_SUITE.factory.toLowerCase();
const REPO_DOCS = APP_GITHUB_URL + "/blob/main/docs/";

const linkClass =
  "rounded text-ink underline decoration-white/30 underline-offset-4 hover:decoration-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="font-display text-base font-semibold text-ink">{title}</h3>
      <div className="mt-1 max-w-prose space-y-3 text-mute">{children}</div>
    </div>
  );
}

const P = ({ children }: { children: ReactNode }) => <p className="max-w-prose text-mute">{children}</p>;

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="max-w-prose list-disc space-y-2 pl-5 text-mute marker:text-mute/60">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Get a wallet with some OKB",
    body: `Any EVM wallet works, such as OKX Wallet, MetaMask or Rabby. You need OKB on X Layer for the ${LAUNCH_FEE_OKB} OKB launch fee and a little gas.`,
  },
  { title: "Connect", body: "Press Connect at the top. If your wallet is on another network, OKPad asks it to switch to X Layer (chain 196)." },
  { title: "Describe the token", body: "Add a name, a ticker and artwork. A description and links are optional." },
  {
    title: "Pick the pair and starting price",
    body: `The pair is the coin people buy your token with: OKB, a stablecoin, a major coin or a wrapped stock, ${FIXED_QUOTE_ASSETS.length} in all. You also pick the market cap it starts at. You can buy some yourself inside the launch, before anyone else.`,
  },
  { title: "Choose who earns the fees", body: "Your wallet, another wallet, or everyone who holds the token. You can also add a tax. Both are fixed forever." },
  { title: "Check and confirm", body: "Your wallet shows one transaction for the launch. If your first buy uses a coin other than OKB, you approve that coin first. Trading opens as soon as the launch confirms." },
];

export default function DocsPage() {
  const address = (value: string) => "https://www.oklink.com/xlayer/address/" + value;
  return (
    <div data-docs-page="" className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="Docs" />

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-5 pb-7 sm:px-4 sm:py-10">
        <div className="mb-4 border-b border-white/[0.08] pb-4 sm:mb-10 sm:pb-9">
          <h1 className="font-display text-[26px] font-semibold leading-tight tracking-tight text-ink sm:text-[34px]">How {APP_NAME} works</h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-mute sm:text-base">
            {APP_NAME} lets anyone launch a token on X Layer and trade it right away. Each token gets its own Uniswap V3 pool, the liquidity is
            locked, and the creator earns a share of every trade.
          </p>
        </div>

        <div className="mb-5 lg:hidden">
          <MobileToc items={TOC_ITEMS} />
        </div>

        <div className="grid gap-6 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-14">
          <DesktopToc items={TOC_ITEMS} xUrl={APP_X_URL} xHandle={APP_X_HANDLE} githubUrl={APP_GITHUB_URL} />

          <article className="min-w-0 max-w-3xl">
            <SectionCard id="real-site" title="Check you're on the real site">
              <P>People copy crypto sites to steal from visitors. Before you connect a wallet, compare what you see with this list.</P>
              <Facts
                rows={[
                  { term: "Web address", children: `${APP_DOMAIN}, spelled exactly like that in the address bar.` },
                  { term: "X account", children: <Out href={APP_X_URL}>{APP_X_HANDLE}</Out> },
                  {
                    term: "Contracts",
                    children: (
                      <>
                        Every address is under <a className={linkClass} href="#mainnet-contracts">Contract addresses</a>. Before your wallet opens, OKPad
                        shows which contract you are about to use. It should match the one in your wallet.
                      </>
                    ),
                  },
                  { term: "Seed phrase", children: "We never ask for your seed phrase. Anyone who does is trying to rob you." },
                  { term: "Messages", children: "We never message you first." },
                ]}
              />
            </SectionCard>

            <SectionCard id="quick-start" title="Launch a token">
              <ol className="space-y-5">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-4">
                    <span aria-hidden="true" className="w-5 shrink-0 font-display text-xl font-semibold leading-7 text-emerald">{i + 1}</span>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-ink">{step.title}</h3>
                      <p className="max-w-prose text-mute">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Link
                href="/?tab=launch"
                className="inline-flex h-10 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
              >
                Open the launch form
              </Link>
              <Sub title="What can never change after launch">
                <p>
                  The name, ticker, artwork, links, pair, tax and who earns the fees. The supply starts at 1,000,000,000 and can never
                  grow. The token has no owner, and nobody can pause it or block a wallet.
                </p>
              </Sub>
            </SectionCard>

            <SectionCard id="costs" title="What it costs">
              <Facts
                rows={[
                  { term: "Launch fee", children: <>{LAUNCH_FEE_OKB} OKB, paid once to OKPad. The launch form shows the current fee before you confirm.</> },
                  { term: "Gas", children: "Paid in OKB to the X Layer network on every transaction, including launches, trades and claims." },
                  { term: "Liquidity", children: "Nothing. The pool opens with the token supply only, so you don't put in any OKB." },
                  { term: "Your first buy", children: "Optional. Any amount you like, on top of the launch fee." },
                  { term: "Trading", children: <>Every trade pays the pool&apos;s {poolFee} fee. Tokens with a tax cost that much more when traded on OKPad.</> },
                ]}
              />
            </SectionCard>

            <SectionCard id="creator-earnings" title="How creators earn">
              <P>
                Every buy and sell pays a {poolFee} fee to the token&apos;s pool. The creator side gets {pct(CREATOR_BPS)} of that fee, for as long as
                people trade the token.
              </P>
              <P>
                For example, $10,000 of trading makes $100 in pool fees. $70 of that is for the creator, $20 is set aside for buybacks and $10 goes to
                the OKPad treasury.
              </P>
              <Sub title="Getting paid">
                <p>
                  Fees build up in the pool until someone collects them. On the Claim tab, press Collect pool fees, then Claim creator fees. Each one
                  is a transaction. OKB pairs pay in OKB. Other pairs pay in the coin the token is paired with.
                </p>
                <p>
                  Some fees arrive as your own token. The contract sells them for the paired coin, but only at a fair recent price. If it can&apos;t
                  check the price, or there isn&apos;t enough in the pool, that part waits and is tried again later.
                </p>
              </Sub>
            </SectionCard>

            <SectionCard id="token-tax" title="The optional tax">
              <P>
                A creator can add a tax of 0% to 5% at launch. Most tokens don&apos;t need one. It comes on top of the {poolFee} pool fee, is split the
                same way ({pct(CREATOR_BPS)} to the creator side), and can&apos;t be raised, lowered or removed later.
              </P>
              <P>
                <strong className="font-semibold text-ink">The tax only applies to trades made through OKPad.</strong> The token is a normal token with
                nothing built into its transfers, so anyone who trades directly on Uniswap, or through an app that does, skips the tax and pays only
                the {poolFee} pool fee.
              </P>
            </SectionCard>

            <SectionCard id="holder-dividends" title="Paying holders">
              <P>
                At launch, a creator can send their whole {pct(CREATOR_BPS)} share to the people holding the token. The creator wallet then earns no
                creator fees, though it still gets paid as a holder for any tokens it keeps. You don&apos;t stake or sign up. You just hold the token.
              </P>
              <Sub title="How a payout is worked out">
                <p>
                  Fees are paid in rounds. Your part of a round depends on how many tokens you hold and for how long. Someone who holds 1,000 tokens
                  for the full round gets the same as someone who holds 2,000 for half of it.
                </p>
                <p>
                  A round lasts at least 5 minutes and stays open until enough fees have come in. OKPad&apos;s bot closes rounds and sends the money,
                  usually once a round has about $1.50 in it and your part is at least about $0.15. Smaller amounts wait and add up.
                </p>
              </Sub>
              <Sub title="Limits to know about">
                <List
                  items={[
                    "No trades means no fees, and no fees means no payouts. Nothing is promised.",
                    "If you sell or move all your tokens before a round closes, you lose that round. If you sell part, you keep the time you already built up.",
                    "The bot can be late or stop. You can still claim yourself from the token page, and anyone can close a round that is ready.",
                    "If a payout to your wallet fails, you have 90 days to claim it. After that it can go back to the other holders.",
                    "The token's own pool, OKPad's contracts and burn addresses don't earn. Any other contract that holds tokens does.",
                  ]}
                />
              </Sub>
            </SectionCard>

            <SectionCard id="locked-liquidity" title="What LP locked means">
              <P>
                LP is the liquidity: the tokens and coins in the pool that people trade against. On many launchpads the creator can take it out and
                leave holders with nothing to sell into.
              </P>
              <P>
                On {APP_NAME}, the pool position goes to a contract called{" "}
                <Out href={address(LP_LOCKER_ADDRESS)}>LpLocker</Out> during the launch. That contract has no function to withdraw it or move it, for
                the creator or for OKPad. It can only collect the trading fees.
              </P>
              <Sub title="What it does not mean">
                <List
                  items={[
                    "It does not mean the price holds. People can still sell, and that takes coins out of the pool.",
                    "It does not stop the creator from selling tokens they bought. The token page shows what the creator holds.",
                    "The pool starts with only the token in it. The coins on the other side come from buyers, so a new pool can hold very little OKB.",
                  ]}
                />
              </Sub>
            </SectionCard>

            <SectionCard id="how-trading-works" title="Buying and selling">
              <P>
                Tokens trade on Uniswap V3 from the first block. There is no bonding curve to fill and no later move to another exchange. You can use
                the Trade tab, a token&apos;s own page, or any app that supports Uniswap V3 on X Layer.
              </P>
              <Facts
                rows={[
                  { term: "Paying", children: "OKB pairs take OKB straight from your wallet. Other pairs take the paired coin, or OKB if the token has no tax. Taxed tokens need the paired coin." },
                  { term: "Approvals", children: "Buying with OKB needs no approval. Selling a token for the first time asks you to approve it, then to sell." },
                  { term: "Slippage", children: "The price can move before your trade confirms. Slippage is the most you accept. Past that, the trade fails and you only pay gas." },
                  { term: "Price impact", children: "In a small pool, a big trade moves the price against you. OKPad shows this before you confirm." },
                ]}
              />
            </SectionCard>

            {showPairCoins ? (
              <SectionCard id="pair-coins" title="Pairing with another OKPad coin">
                <P>
                  Besides OKB, stablecoins and stocks, a new coin can be paired with another OKPad coin. People then buy it with that coin, and its
                  creator fees are paid in that coin. Offered so far: {PAIR_COINS.map((coin) => coin.symbol).join(", ")}. The launch form shows
                  the ones you can pick now. OKPad checks each one by hand first, and can stop offering it for new launches at any time.
                </P>
                <P>
                  <strong className="font-semibold text-ink">A coin like this is priced in the other coin.</strong> If the other coin falls, this
                  coin&apos;s dollar value falls too, even when nobody sells it.
                </P>
                <List
                  items={[
                    "You can still buy and sell with OKB. The trade then goes through two pools or more, and each launch pool takes its 1% fee. The price impact you see counts all of them.",
                    "Dollar amounts are estimates. They use the lower of the other coin's price now and its average over the last minutes, and disappear when its pool is too small to trust.",
                    "Your first buy inside the launch is paid in the other coin, so you need some in your wallet first.",
                    "If OKPad stops offering a pair, coins that already use it keep trading, and their fees can still be collected and claimed.",
                    "Being offered as a pair is not a recommendation. OKPad does not vouch for any coin's price.",
                  ]}
                />
                <P>
                  How a coin is checked is written down in <Out href={REPO_DOCS + "pair-coins.md"}>Pair coins</Out>.
                </P>
              </SectionCard>
            ) : null}

            <SectionCard id="security-verification" title="Risks">
              <P>
                <strong className="font-semibold text-ink">There is no independent third-party audit yet.</strong> The contracts were tested and reviewed
                by the people who build OKPad, which is not the same thing.
              </P>
              <List
                items={[
                  "Anyone can launch a token, and OKPad does not review them. Copies of well-known names are common, so check the address.",
                  "Most new tokens lose most of their value. Don't put in more than you can lose.",
                  <>
                    OKPad&apos;s owner key can change the launch fee, turn pairs on or off for new launches, pick the one official
                    token that buybacks buy, and adjust how buybacks run. It can&apos;t
                    take locked liquidity, your tokens, unclaimed fees or payouts, or change a token that is already launched.{" "}
                    <Out href={REPO_DOCS + "admin-powers.md"}>Every owner power</Out>
                  </>,
                  "Transactions can't be undone. Read what your wallet shows before you sign.",
                ]}
              />
              <P>
                The longer list, with the technical limits, is in <Out href={REPO_DOCS + "risks.md"}>Known risks</Out>. Found a bug? Follow the{" "}
                <Out href={APP_GITHUB_URL + "/blob/main/SECURITY.md"}>security policy</Out> and report it privately.
              </P>
            </SectionCard>

            <SectionCard id="fee-structure" title="Where fees go">
              <P>The {poolFee} pool fee and any token tax are split the same way by the FeeRouter contract. Nobody can change the split.</P>
              <Facts
                rows={[
                  { term: pct(CREATOR_BPS) + " creator side", children: "To the wallet chosen at launch, or to holders if the creator picked that." },
                  {
                    term: pct(BUYBACK_BPS) + " buybacks",
                    children: mainTokenUnset(MAIN_TOKEN_ADDRESS)
                      ? "Meant for buying back and burning an official OKPad token. There isn't one yet, so this share waits in the FeeRouter contract and no buyback can run."
                      : "Buys OKPad's official token and sends it to an address nobody controls. Anyone can trigger a buyback.",
                  },
                  {
                    term: pct(TREASURY_BPS) + " OKPad treasury",
                    children:
                      "To the OKPad treasury wallet, along with the launch fee. The treasury supports builders who launch on OKPad, including grants and boosts for promising projects, covers running costs such as servers, RPC, audits and keeper gas, and is used to grow the launchpad.",
                  },
                ]}
              />
              {mainTokenUnset(MAIN_TOKEN_ADDRESS) ? (
                <P>If someone offers you an official OKPad token today, it is not real.</P>
              ) : (
                <AddressTile label="Official OKPad token" value={MAIN_TOKEN_ADDRESS} href={address(MAIN_TOKEN_ADDRESS)} />
              )}
              <P>
                Referrals are not active. Nothing is paid for inviting people. <Link className={linkClass} href="/analytics">Analytics</Link> shows the
                fees collected so far.
              </P>
            </SectionCard>

            <SectionCard id="versions" title="Contract versions">
              <P>
                {onV15
                  ? "New tokens launch on OKPad's V1.5 contracts. When a newer version goes live, new launches will use that one."
                  : "New tokens launch on OKPad's current contracts, listed below. Tokens launched earlier may be on V1.5."}
              </P>
              <P>
                Contracts can&apos;t be edited after they are deployed, so a token stays on the version that launched it. Older tokens keep trading,
                their liquidity stays locked, and their fees and payouts can still be claimed here. OKPad picks the right contracts for each token.
              </P>
              {onV15 ? null : (
                <div className="border-t border-white/[0.06]">
                  <AddressTile label="V1.5 DirectLaunchFactory" value={V1_5_SUITE.factory} href={address(V1_5_SUITE.factory)} />
                  <AddressTile label="V1.5 LpLocker" value={V1_5_SUITE.lpLocker} href={address(V1_5_SUITE.lpLocker)} />
                  <AddressTile label="V1.5 FeeRouter" value={V1_5_SUITE.feeRouter} href={address(V1_5_SUITE.feeRouter)} />
                </div>
              )}
            </SectionCard>

            <SectionCard
              id="mainnet-contracts"
              title="Contract addresses"
              subtitle="The contracts new launches use on X Layer. The source code of each one is published on Sourcify, so anyone can compare it with what is deployed."
            >
              <ContractDirectoryTable contracts={VERIFIED_CONTRACTS} />
              <details className="group border-b border-white/[0.06]">
                <summary className="cursor-pointer rounded py-3 text-sm font-medium text-ink">Network, Uniswap and treasury addresses</summary>
                <div className="border-t border-white/[0.06]">
                  <AddressTile label="Chain ID" value="196" />
                  <AddressTile label="RPC" value={CHAINS.mainnet.rpcUrl} />
                  {CHAINS.mainnet.fallbackRpcUrl ? <AddressTile label="Backup RPC" value={CHAINS.mainnet.fallbackRpcUrl} /> : null}
                  <AddressTile label="OKPad treasury" value={PLATFORM_TREASURY_ADDRESS} href={address(PLATFORM_TREASURY_ADDRESS)} />
                  {(
                    [
                      ["Wrapped OKB", CHAINS.mainnet.wokb],
                      ["UniswapV3Factory", CHAINS.mainnet.v3Factory],
                      ["PositionManager", CHAINS.mainnet.positionManager],
                      ["SwapRouter02", CHAINS.mainnet.swapRouter02],
                      ["QuoterV2", CHAINS.mainnet.quoterV2],
                      ["Multicall3", MULTICALL3],
                    ] as const
                  ).map(([label, value]) => (value ? <AddressTile key={label} label={label} value={value} href={address(value)} /> : null))}
                </div>
              </details>
              <details className="!mt-0 border-b border-white/[0.06]">
                <summary className="cursor-pointer rounded py-3 text-sm font-medium text-ink">All {FIXED_QUOTE_ASSETS.length} coins you can pair with</summary>
                <div className="border-t border-white/[0.06]">
                  {FIXED_QUOTE_ASSETS.map((asset) => (
                    <AddressTile key={asset.id} label={asset.symbol} value={asset.address} href={address(asset.address)} />
                  ))}
                </div>
              </details>
            </SectionCard>

            <SectionCard
              id="sdk-cli-mcp"
              title="For developers"
              subtitle="An SDK, a command line tool and an MCP server for AI agents. None of them are on npm, so build them from the repository."
            >
              <CodeBlock title="SDK" language="TypeScript" code={SDK_SNIPPET} />
              <CodeBlock title="Command line" language="bash" code={CLI_SNIPPET} />
              <CodeBlock title="MCP server" language="JSON" code={MCP_SNIPPET} />
              <P>
                Full guides: <Out href={REPO_DOCS + "integrate.md"}>Integrate</Out>, <Out href={REPO_DOCS + "contracts.md"}>Contracts</Out> and{" "}
                <Out href={REPO_DOCS + "dividends.md"}>Holder dividends</Out>.
                {BUILD_PAGE_ENABLED ? (
                  <>
                    {" "}
                    For example coins and project ideas, see <Link className={linkClass} href="/build">Build</Link>.
                  </>
                ) : null}
              </P>
            </SectionCard>
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
