import Link from "@/components/LocaleLink";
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
import { QUOTE_ASSETS } from "@/lib/quotes";
import { CURRENT_SUITE, V1_5_SUITE } from "@/lib/suites";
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
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { serverText } from "@/lib/i18n/server";

const TOC_ITEMS: TocItem[] = [
  { id: "real-site", label: en.docs_page.checkYouReOnThe, group: "guide" },
  { id: "quick-start", label: en.NotFoundPage.launchAToken, group: "guide" },
  { id: "costs", label: en.docs_page.whatItCosts, group: "guide" },
  { id: "creator-earnings", label: en.docs_page.howCreatorsEarn, group: "guide" },
  { id: "token-tax", label: en.docs_page.theOptionalTax, group: "guide" },
  { id: "holder-dividends", label: en.docs_page.payingHolders, group: "guide" },
  { id: "locked-liquidity", label: en.docs_page.whatLpLockedMeans, group: "guide" },
  { id: "how-trading-works", label: en.docs_page.buyingAndSelling, group: "guide" },
  { id: "security-verification", label: en.docs_page.risks, group: "guide" },
  { id: "fee-structure", label: en.docs_page.whereFeesGo, group: "reference" },
  { id: "versions", label: en.docs_page.contractVersions, group: "reference" },
  { id: "mainnet-contracts", label: en.docs_page.contractAddresses, group: "reference" },
  { id: "sdk-cli-mcp", label: en.docs_page.forDevelopers, group: "reference" },
];

const VERIFIED_CONTRACTS: VerifiedContract[] = [
  { name: en.docs_page.directlaunchfactory, role: en.docs_page.createsEachTokenAndIts, address: LAUNCHPAD_ADDRESS },
  { name: en.docs_page.launchpadtokendeployer, role: en.docs_page.deploysTheTokenContractFor, address: LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS },
  { name: en.docs_page.lplocker, role: en.docs_page.holdsEveryPoolPositionAnd, address: LP_LOCKER_ADDRESS },
  { name: en.docs_page.feerouter, role: en.docs_page.splitsTheFeesCreatorsClaim, address: FEE_ROUTER_ADDRESS },
  { name: en.docs_page.taxrouter, role: en.docs_page.takesATokenSTax, address: TAX_ROUTER_ADDRESS },
  { name: en.docs_page.holderdividendfactory, role: en.docs_page.createsAPayoutContractFor, address: HOLDER_DIVIDEND_FACTORY_ADDRESS },
  { name: en.docs_page.holderdividendpool, role: en.docs_page.theTemplateEachPayoutContract, address: HOLDER_DIVIDEND_POOL_IMPLEMENTATION },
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

async function Sub({ title, children }: { title: string; children: ReactNode }) {
  const { tx } = await serverText();
  return (
    <div className="min-w-0">
      <h3 className="font-display text-base font-semibold text-ink">{tx(title)}</h3>
      <div className="mt-1 max-w-prose space-y-3 text-mute">{children}</div>
    </div>
  );
}

const P = ({ children }: { children: ReactNode }) => <p className="max-w-prose text-mute">{children}</p>;

async function List({ items }: { items: ReactNode[] }) {
  const { tx } = await serverText();
  return (
    <ul className="max-w-prose list-disc space-y-2 pl-5 text-mute marker:text-mute/60">
      {items.map((item, i) => (
        <li key={i}>{typeof item === "string" ? tx(item) : item}</li>
      ))}
    </ul>
  );
}

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: en.docs_page.getAWalletWithSome,
    body: `Any EVM wallet works, such as OKX Wallet, MetaMask or Rabby. You need OKB on X Layer for the ${LAUNCH_FEE_OKB} OKB launch fee and a little gas.`,
  },
  { title: en.docs_page.connect, body: en.docs_page.pressConnectAtTheTop },
  { title: en.docs_page.describeTheToken, body: en.docs_page.addANameATicker },
  {
    title: en.docs_page.pickThePairAndStarting,
    body: `The pair is the coin people buy your token with: OKB, a stablecoin, a major coin or a wrapped stock, ${QUOTE_ASSETS.length} in all. You also pick the market cap it starts at. You can buy some yourself inside the launch, before anyone else.`,
  },
  { title: en.docs_page.chooseWhoEarnsTheFees, body: en.docs_page.yourWalletAnotherWalletOr },
  { title: en.docs_page.checkAndConfirm, body: en.docs_page.yourWalletShowsOneTransaction },
];

export default async function DocsPage() {
  const { tx } = await serverText();
  const address = (value: string) => "https://www.oklink.com/xlayer/address/" + value;
  return (
    <div data-docs-page="" className="min-h-screen bg-paper text-ink">
      <SiteHeader title={tx(en.docs_page.docs)} />

      <main className="mx-auto max-w-6xl px-3 py-7 sm:px-4 sm:py-10">
        <div className="mb-7 border-b border-white/[0.08] pb-7 sm:mb-10 sm:pb-9">
          <h1 className="font-display text-[26px] font-semibold leading-tight tracking-tight text-ink sm:text-[34px]"><T k="docs_page.howWorks" vars={{ v0: APP_NAME }} /></h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-mute sm:text-base"><T k="docs_page.letsAnyoneLaunchAToken" vars={{ v0: APP_NAME }} /></p>
        </div>

        <div className="mb-5 lg:hidden">
          <MobileToc items={TOC_ITEMS} />
        </div>

        <div className="grid gap-6 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-14">
          <DesktopToc items={TOC_ITEMS} xUrl={APP_X_URL} xHandle={APP_X_HANDLE} githubUrl={APP_GITHUB_URL} />

          <article className="min-w-0 max-w-3xl">
            <SectionCard id="real-site" title={tx(en.docs_page.checkYouReOnThe)}>
              <P><T k="docs_page.peopleCopyCryptoSitesTo" /></P>
              <Facts
                rows={[
                  { term: en.docs_page.webAddress, children: `${APP_DOMAIN}, spelled exactly like that in the address bar.` },
                  { term: en.docs_page.xAccount, children: <Out href={APP_X_URL}>{APP_X_HANDLE}</Out> },
                  {
                    term: en.docs_page.contracts,
                    children: (
                      <><T k="docs_page.everyAddressIsUnderContract" parts={{ t0: <a className={linkClass} href="#mainnet-contracts">Contract addresses</a> }} /></>
                    ),
                  },
                  { term: en.docs_page.seedPhrase, children: en.docs_page.weNeverAskForYour },
                  { term: en.docs_page.messages, children: en.docs_page.weNeverMessageYouFirst },
                ]}
              />
            </SectionCard>

            <SectionCard id="quick-start" title={tx(en.NotFoundPage.launchAToken)}>
              <ol className="space-y-5">
                {STEPS.map((step, i) => (
                  <li key={tx(step.title)} className="flex gap-4">
                    <span aria-hidden="true" className="w-5 shrink-0 font-display text-xl font-semibold leading-7 text-emerald">{i + 1}</span>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-ink">{tx(step.title)}</h3>
                      <p className="max-w-prose text-mute">{typeof step.body === "string" ? tx(step.body) : step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Link
                href="/?tab=launch"
                className="inline-flex h-10 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-cta-ink hover:bg-cta-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
              ><T k="docs_page.openTheLaunchForm" /></Link>
              <Sub title={tx(en.docs_page.whatCanNeverChangeAfter)}>
                <p><T k="docs_page.theNameTickerArtworkLinks" /></p>
              </Sub>
            </SectionCard>

            <SectionCard id="costs" title={tx(en.docs_page.whatItCosts)}>
              <Facts
                rows={[
                  { term: en.home_HomeIntro.launchFee, children: <><T k="docs_page.okbPaidOnceToOkpad" vars={{ v0: LAUNCH_FEE_OKB }} /></> },
                  { term: en.docs_page.gas, children: en.docs_page.paidInOkbToThe },
                  { term: en.home_HomeIntro.liquidity, children: en.docs_page.nothingThePoolOpensWith },
                  { term: en.docs_page.yourFirstBuy, children: en.docs_page.optionalAnyAmountYouLike },
                  { term: en.docs_page.trading, children: <><T k="docs_page.everyTradePaysThePool" vars={{ v0: poolFee }} /></> },
                ]}
              />
            </SectionCard>

            <SectionCard id="creator-earnings" title={tx(en.docs_page.howCreatorsEarn)}>
              <P><T k="docs_page.everyBuyAndSellPays" vars={{ v0: poolFee, v1: pct(CREATOR_BPS) }} /></P>
              <P><T k="docs_page.forExample10000Of" /></P>
              <Sub title={tx(en.docs_page.gettingPaid)}>
                <p><T k="docs_page.feesBuildUpInThe" /></p>
                <p><T k="docs_page.someFeesArriveAsYour" /></p>
              </Sub>
            </SectionCard>

            <SectionCard id="token-tax" title={tx(en.docs_page.theOptionalTax)}>
              <P><T k="docs_page.aCreatorCanAddA" vars={{ v0: poolFee, v1: pct(CREATOR_BPS) }} /></P>
              <P><T k="docs_page.theTaxOnlyAppliesTo" vars={{ v0: poolFee }} parts={{ t0: <strong className="font-semibold text-ink">The tax only applies to trades made through OKPad.</strong> }} /></P>
            </SectionCard>

            <SectionCard id="holder-dividends" title={tx(en.docs_page.payingHolders)}>
              <P><T k="docs_page.atLaunchACreatorCan" vars={{ v0: pct(CREATOR_BPS) }} /></P>
              <Sub title={tx(en.docs_page.howAPayoutIsWorked)}>
                <p><T k="docs_page.feesArePaidInRounds" /></p>
                <p><T k="docs_page.aRoundLastsAtLeast" /></p>
              </Sub>
              <Sub title={tx(en.docs_page.limitsToKnowAbout)}>
                <List
                  items={[
                    en.docs_page.noTradesMeansNoFees,
                    en.docs_page.ifYouSellOrMove,
                    en.docs_page.theBotCanBeLate,
                    en.docs_page.ifAPayoutToYour,
                    en.docs_page.theTokenSOwnPool,
                  ]}
                />
              </Sub>
            </SectionCard>

            <SectionCard id="locked-liquidity" title={tx(en.docs_page.whatLpLockedMeans)}>
              <P><T k="docs_page.lpIsTheLiquidityThe" /></P>
              <P><T k="docs_page.onThePoolPositionGoes" vars={{ v0: APP_NAME }} parts={{ t0: <Out href={address(LP_LOCKER_ADDRESS)}>LpLocker</Out> }} /></P>
              <Sub title={tx(en.docs_page.whatItDoesNotMean)}>
                <List
                  items={[
                    en.docs_page.itDoesNotMeanThe,
                    en.docs_page.itDoesNotStopThe,
                    en.docs_page.thePoolStartsWithOnly,
                  ]}
                />
              </Sub>
            </SectionCard>

            <SectionCard id="how-trading-works" title={tx(en.docs_page.buyingAndSelling)}>
              <P><T k="docs_page.tokensTradeOnUniswapV3" /></P>
              <Facts
                rows={[
                  { term: en.docs_page.paying, children: en.docs_page.okbPairsTakeOkbStraight },
                  { term: en.docs_page.approvals, children: en.docs_page.buyingWithOkbNeedsNo },
                  { term: en.token_TradePanel.slippage, children: en.docs_page.thePriceCanMoveBefore },
                  { term: en.token_TradePanel.priceImpact, children: en.docs_page.inASmallPoolA },
                ]}
              />
            </SectionCard>

            <SectionCard id="security-verification" title={tx(en.docs_page.risks)}>
              <P><T k="docs_page.thereIsNoIndependentThird" parts={{ t0: <strong className="font-semibold text-ink">There is no independent third-party audit yet.</strong> }} /></P>
              <List
                items={[
                  en.docs_page.anyoneCanLaunchAToken,
                  en.docs_page.mostNewTokensLoseMost,
                  <><T k="docs_page.okpadSOwnerKeyCan" parts={{ t0: <Out href={REPO_DOCS + "admin-powers.md"}>Every owner power</Out> }} /></>,
                  en.docs_page.transactionsCanTBeUndone,
                ]}
              />
              <P><T k="docs_page.theLongerListWithThe" parts={{ t0: <Out href={REPO_DOCS + "risks.md"}>Known risks</Out>, t1: <Out href={APP_GITHUB_URL + "/blob/main/SECURITY.md"}>security policy</Out> }} /></P>
            </SectionCard>

            <SectionCard id="fee-structure" title={tx(en.docs_page.whereFeesGo)}>
              <P><T k="docs_page.thePoolFeeAndAny" vars={{ v0: poolFee }} /></P>
              <Facts
                rows={[
                  { term: tx(pct(CREATOR_BPS) + " creator side"), children: en.docs_page.toTheWalletChosenAt },
                  {
                    term: pct(BUYBACK_BPS) + " buybacks",
                    children: mainTokenUnset(MAIN_TOKEN_ADDRESS)
                      ? tx(en.docs_page.meantForBuyingBackAnd)
                      : tx(en.docs_page.buysOkpadSOfficialToken),
                  },
                  { term: pct(TREASURY_BPS) + " OKPad", children: en.docs_page.toOkpadSTreasuryWallet },
                ]}
              />
              {mainTokenUnset(MAIN_TOKEN_ADDRESS) ? (
                <P><T k="docs_page.ifSomeoneOffersYouAn" /></P>
              ) : (
                <AddressTile label={tx(en.docs_page.officialOkpadToken)} value={MAIN_TOKEN_ADDRESS} href={address(MAIN_TOKEN_ADDRESS)} />
              )}
              <P><T k="docs_page.referralsAreNotActiveNothing" parts={{ t0: <Link className={linkClass} href="/analytics">Analytics</Link> }} /></P>
            </SectionCard>

            <SectionCard id="versions" title={tx(en.docs_page.contractVersions)}>
              <P>
                {onV15
                  ? tx(en.docs_page.newTokensLaunchOnOkpad)
                  : tx(en.docs_page.newTokensLaunchOnOkpad2)}
              </P>
              <P><T k="docs_page.contractsCanTBeEdited" /></P>
              {onV15 ? null : (
                <div className="border-t border-white/[0.06]">
                  <AddressTile label={tx(en.docs_page.v15Directlaunchfactory)} value={V1_5_SUITE.factory} href={address(V1_5_SUITE.factory)} />
                  <AddressTile label={tx(en.docs_page.v15Lplocker)} value={V1_5_SUITE.lpLocker} href={address(V1_5_SUITE.lpLocker)} />
                  <AddressTile label={tx(en.docs_page.v15Feerouter)} value={V1_5_SUITE.feeRouter} href={address(V1_5_SUITE.feeRouter)} />
                </div>
              )}
            </SectionCard>

            <SectionCard
              id="mainnet-contracts"
              title={tx(en.docs_page.contractAddresses)}
              subtitle={tx(en.docs_page.theContractsNewLaunchesUse)}
            >
              <ContractDirectoryTable contracts={VERIFIED_CONTRACTS} />
              <details className="group border-b border-white/[0.06]">
                <summary className="cursor-pointer rounded py-3 text-sm font-medium text-ink"><T k="docs_page.networkUniswapAndTreasuryAddresses" /></summary>
                <div className="border-t border-white/[0.06]">
                  <AddressTile label={tx(en.docs_page.chainId)} value="196" />
                  <AddressTile label={tx(en.docs_page.rpc)} value={CHAINS.mainnet.rpcUrl} />
                  {CHAINS.mainnet.fallbackRpcUrl ? <AddressTile label={tx(en.docs_page.backupRpc)} value={CHAINS.mainnet.fallbackRpcUrl} /> : null}
                  <AddressTile label={tx(en.docs_page.okpadTreasury)} value={PLATFORM_TREASURY_ADDRESS} href={address(PLATFORM_TREASURY_ADDRESS)} />
                  {(
                    [
                      [en.docs_page.wrappedOkb, CHAINS.mainnet.wokb],
                      [en.docs_page.uniswapv3factory, CHAINS.mainnet.v3Factory],
                      [en.docs_page.positionmanager, CHAINS.mainnet.positionManager],
                      [en.docs_page.swaprouter02, CHAINS.mainnet.swapRouter02],
                      [en.docs_page.quoterv2, CHAINS.mainnet.quoterV2],
                      [en.docs_page.multicall3, MULTICALL3],
                    ] as const
                  ).map(([label, value]) => (value ? <AddressTile key={label} label={label} value={value} href={address(value)} /> : null))}
                </div>
              </details>
              <details className="!mt-0 border-b border-white/[0.06]">
                <summary className="cursor-pointer rounded py-3 text-sm font-medium text-ink"><T k="docs_page.allCoinsYouCanPair" vars={{ v0: QUOTE_ASSETS.length }} /></summary>
                <div className="border-t border-white/[0.06]">
                  {QUOTE_ASSETS.map((asset) => (
                    <AddressTile key={asset.id} label={asset.symbol} value={asset.address} href={address(asset.address)} />
                  ))}
                </div>
              </details>
            </SectionCard>

            <SectionCard
              id="sdk-cli-mcp"
              title={tx(en.docs_page.forDevelopers)}
              subtitle={tx(en.docs_page.anSdkACommandLine)}
            >
              <CodeBlock title={tx(en.docs_page.sdk)} language="TypeScript" code={SDK_SNIPPET} />
              <CodeBlock title={tx(en.docs_page.commandLine)} language="bash" code={CLI_SNIPPET} />
              <CodeBlock title={tx(en.docs_page.mcpServer)} language="JSON" code={MCP_SNIPPET} />
              <P><T k="docs_page.fullGuidesIntegrateContractsAnd" parts={{ t0: <Out href={REPO_DOCS + "integrate.md"}>Integrate</Out>, t1: <Out href={REPO_DOCS + "contracts.md"}>Contracts</Out>, t2: <Out href={REPO_DOCS + "dividends.md"}>Holder dividends</Out> }} /></P>
            </SectionCard>
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
