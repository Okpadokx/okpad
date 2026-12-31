import type { Metadata } from "next";
import Link from "@/components/LocaleLink";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CodeBlock } from "@/app/docs/DocsComponents";
import { ExampleCard } from "@/components/build/ExampleCard";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { IDEAS, INSTALL_SAMPLE, TOOLS, docsUrl } from "@/lib/buildGuide";
import { APP_GITHUB_URL, APP_NAME, BPS_DENOMINATOR, BUILD_PAGE_ENABLED, CREATOR_BPS, LAUNCH_FEE_OKB, POOL_FEE } from "@/lib/config";
import { availableExamples } from "@/lib/exampleCoins";
import { QUOTE_ASSETS } from "@/lib/quotes";
import { T, serverText } from "@/lib/i18n/server";
import { v } from "@/lib/i18n/text";

const title = `Build | ${APP_NAME}`;
const description = "Example coin setups you can open in the launch form, and the SDK, command line tool, MCP server and data for building on OKPad.";
const shareImage = { url: "/og-build.jpg", width: 1200, height: 630, type: "image/jpeg", alt: "Launch a coin, or build on top of one. OKPad on X Layer." };

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/build" },
  openGraph: { title, description, url: "/build", siteName: APP_NAME, type: "website", images: [shareImage] },
  twitter: { card: "summary_large_image", title, description, images: [shareImage.url] },
};

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta";
const textLink = `rounded text-ink underline decoration-white/30 underline-offset-4 hover:decoration-white ${focus}`;
const sectionTitle = "font-display text-2xl font-bold tracking-tight text-ink sm:text-[32px] sm:leading-tight";

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={textLink}>
      {children}
      <span className="sr-only"><T> (opens in a new tab)</T></span>
    </a>
  );
}

export default function BuildPage() {
  const { t } = await serverText();
  if (!BUILD_PAGE_ENABLED) notFound();
  const examples = availableExamples();
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("Build")} />

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-8 pt-8 sm:px-4 sm:pt-14">
        <div className="max-w-3xl">
          <h1 className="font-display text-balance text-[34px] font-bold leading-[1.06] tracking-[-0.035em] text-ink sm:text-[54px]"><T>Launch a coin, or build on top of one</T></h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-mute sm:text-[17px]">
            <T>Pick a setup and open it in the launch form. Or use the same open source code as this site to make your own app, bot or agent on X Layer.</T>
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="#launch" className={`btn-chrome inline-flex min-h-11 items-center rounded-md px-5 font-display text-sm font-bold ${focus}`}>
              <T>What you can launch</T>
            </a>
            <a
              href="#develop"
              className={`inline-flex min-h-11 items-center rounded-md border border-chrome/40 px-5 font-display text-sm font-bold text-ink transition-colors hover:border-chrome ${focus}`}
            >
              <T>What you can build</T>
            </a>
          </div>
        </div>

        <section id="launch" aria-labelledby="launch-heading" className="scroll-mt-28 pt-14 sm:pt-20">
          <h2 id="launch-heading" className={sectionTitle}>
            <T>What you can launch</T>
          </h2>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-mute">
            <T>These coins are made up to show what the settings do. OKPad has not launched any of them. Each button opens the launch form with the settings filled in.
            You add the name, ticker and picture, and nothing launches until you approve it in your wallet.</T>
          </p>
          <ul className="mt-7 grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            {examples.map((coin) => (
              <ExampleCard key={coin.setup} coin={coin} />
            ))}
          </ul>
          <dl className="mt-8 grid gap-x-10 gap-y-5 text-sm leading-relaxed sm:grid-cols-3">
            <div>
              <dt className="font-semibold text-ink"><T>The same for every coin</T></dt>
              <dd className="mt-1 text-mute">
                <T>1 billion supply, liquidity locked for good, and {v(LAUNCH_FEE_OKB)} OKB plus gas to launch. Each trade pays a {v(POOL_FEE / 10_000)}% pool fee, and{" "}
                {v((CREATOR_BPS / BPS_DENOMINATOR) * 100)}% of that is the creator&apos;s share.</T>
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-ink"><T>Set once</T></dt>
              <dd className="mt-1 text-mute">
                <T>The pair, the tax and who gets the creator fees can&apos;t be changed after launch. The tax applies to trades made through OKPad, not to direct
                Uniswap trades.</T>
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-ink"><T>Other pairs</T></dt>
              <dd className="mt-1 text-mute">
                <T>There are {v(QUOTE_ASSETS.length)} coins to pair with, including other stablecoins and wrapped stocks. Read{" "}
                <Link href="/docs" className={textLink}>
                  how it works
                </Link>{" "}
                before you pick.</T>
              </dd>
            </div>
          </dl>
        </section>

        <section id="develop" aria-labelledby="develop-heading" className="scroll-mt-28 pt-16 sm:pt-24">
          <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div>
              <h2 id="develop-heading" className={sectionTitle}>
                <T>What you can build</T>
              </h2>
              <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-mute">
                <T>Everything here is in </T><Out href={APP_GITHUB_URL}><T>one public repository</T></Out><T>. The packages are not on npm, so you build them from the source. You
                need Node.js 20 or newer.</T>
              </p>
              <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-mute">
                <T>None of these tools signs or sends a transaction. They prepare it, and a wallet approves it.</T>
              </p>
            </div>
            <CodeBlock {...INSTALL_SAMPLE} />
          </div>

          <ul className="mt-10 border-t border-line sm:mt-12">
            {TOOLS.map((tool) => (
              <li key={tool.id} data-testid="build-tool" className="grid gap-x-12 gap-y-4 border-b border-line py-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:py-10">
                <div>
                  <h3 className="font-display text-lg font-bold tracking-tight text-ink sm:text-xl">{tool.name}</h3>
                  <p className="mt-2 max-w-md text-[15px] leading-relaxed text-mute">{tool.what}</p>
                  <p className="mt-3 text-sm">
                    <Out href={docsUrl(tool.docs)}>{tool.id === "tokenlists" ? t("The list on GitHub") : t`${tool.name} on GitHub`}</Out>
                  </p>
                </div>
                <CodeBlock {...tool.sample} />
              </li>
            ))}
          </ul>

          <h3 className="mt-14 font-display text-xl font-bold tracking-tight text-ink sm:mt-20 sm:text-2xl"><T>Four projects to start from</T></h3>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-mute"><T>Each one lists the calls it needs, in the order you would make them.</T></p>
          <ul className="mt-7 grid gap-x-12 gap-y-10 md:grid-cols-2">
            {IDEAS.map((idea) => (
              <li key={idea.title} data-testid="build-idea" className="flex min-w-0 flex-col border-t-2 border-chrome/70 pt-4">
                <h4 className="font-display text-lg font-bold tracking-tight text-ink">{idea.title}</h4>
                <p className="mt-1 text-[15px] leading-relaxed text-mute">{idea.what}</p>
                <ol className="mt-4 divide-y divide-hairline border-y border-hairline text-sm">
                  {idea.calls.map((step) => (
                    <li key={step.call} className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-3 py-2.5 leading-relaxed">
                      <span className="text-mute">{step.source}</span>
                      <span className="text-mute">
                        <code className="font-semibold text-ink">{step.call}</code> {step.does}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-sm leading-relaxed text-ink">{idea.watch}</p>
              </li>
            ))}
          </ul>

          <p className="mt-14 max-w-3xl border-t border-line pt-6 text-[15px] leading-relaxed text-mute">
            <T>Reading contracts directly? The{" "}
            <Link href="/docs#mainnet-contracts" className={textLink}>
              contract addresses
            </Link>{" "}
            are in the docs, and the </T><Out href={docsUrl("docs/integrate.md")}><T>integration guide</T></Out><T> covers the web API. If you find a bug, please</T>{" "}
            <Out href={docsUrl("SECURITY.md")}><T>report it privately</T></Out>.
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
