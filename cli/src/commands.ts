import { randomBytes } from "node:crypto";
import { formatUnits, getAddress, isAddress, type Hex } from "viem";
import {
  LAUNCH_FEE_WEI,
  QUOTE_ASSETS,
  XLAYER_MAINNET_ADDRESSES as A,
  XLAYER_MAINNET_CHAIN_ID,
  ZERO_ADDRESS,
  antiMevWindow,
  antiSnipeDuration,
  antiSnipeModeName,
  computeAntiSnipeFee,
  directLaunchFactoryAbi,
  encodeLaunchQuotedCall,
  feeRouterAbi,
  getParkedReleaseStream,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  lpLockerAbi,
  previewPartnerFeeSplit,
  quoteByAddress,
  quoteBySymbol,
  pairCoinNote,
  quoteCategory,
  validateV2LaunchConfig,
  findTokenSuite,
  suiteForToken,
  legacySuites,
  type ProtocolSuite,
  type Address,
  type ParkedReleaseStream,
  type V2LaunchConfig,
} from "@okpad/sdk";
import { connectReadOnly, factoryQuoteAbi, positionManagerOwnerAbi, type RpcSession } from "./chain.js";
import { fmtUnits, isoTime, kv, shortAddr, table } from "./format.js";

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
  }
}

export interface CommandResult {
  readonly data: unknown;
  readonly text: string;
  readonly exitCode?: number;
}

export interface GlobalOptions {
  readonly rpc?: string;
}

type Flags = Record<string, string | boolean>;

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

function requireAddress(value: string | undefined, label: string): Address {
  if (!value) throw new CliError(`${label} is required`);
  if (!isAddress(value, { strict: false })) throw new CliError(`${label} must be a 0x-prefixed 20-byte address; got "${value}"`);
  return getAddress(value);
}

function parseUintFlag(value: string | boolean | undefined, label: string, fallback?: bigint): bigint {
  if (value === undefined) {
    if (fallback !== undefined) return fallback;
    throw new CliError(`${label} is required`);
  }
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new CliError(`${label} must be a non-negative integer; got "${String(value)}"`);
  }
  return BigInt(value);
}

function parseIntFlag(value: string | boolean | undefined, label: string, fallback?: number): number {
  const n = parseUintFlag(value, label, fallback === undefined ? undefined : BigInt(fallback));
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new CliError(`${label} is too large`);
  return Number(n);
}

function stringFlag(flags: Flags, name: string): string | undefined {
  const v = flags[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new CliError(`--${name} needs a value`);
  return v;
}

function resolveQuote(ref: string | undefined): { address: Address; symbol: string | null } {
  if (ref === undefined) return { address: A.WOKB, symbol: "OKB" };
  if (isAddress(ref, { strict: false })) {
    const q = quoteByAddress(ref);
    return { address: getAddress(ref), symbol: q?.symbol ?? null };
  }
  const q = quoteBySymbol(ref) ?? QUOTE_ASSETS.find((x) => x.id.toLowerCase() === ref.toLowerCase());
  if (!q) {
    throw new CliError(`Unknown quote "${ref}". Use a quote address or a symbol from \`okpad quotes\` (e.g. OKB, USDC, wNVDAx).`);
  }
  return { address: q.address, symbol: q.symbol };
}

function header(session: RpcSession, title: string): string {
  return `${title} — X Layer Mainnet (chain ${XLAYER_MAINNET_CHAIN_ID}), block ${session.blockNumber}\n`;
}

// ---------------------------------------------------------------------------
// quotes
// ---------------------------------------------------------------------------

export async function cmdQuotes(opts: GlobalOptions): Promise<CommandResult> {
  const session = await connectReadOnly(opts.rpc);
  const { client } = session;
  const factory = A.DirectLaunchFactory;
  const count = await client.readContract({ address: factory, abi: directLaunchFactoryAbi, functionName: "allowedQuoteCount" });
  const addresses = await Promise.all(
    Array.from({ length: Number(count) }, (_, i) =>
      client.readContract({ address: factory, abi: factoryQuoteAbi, functionName: "allowedQuotes", args: [BigInt(i)] }),
    ),
  );
  const configs = await Promise.all(
    addresses.map((q) => client.readContract({ address: factory, abi: factoryQuoteAbi, functionName: "quoteConfig", args: [q] })),
  );
  const quotes = addresses.map((address, i) => {
    const [allowed, decimals, p0, p1, p2] = configs[i]!;
    const known = quoteByAddress(address);
    return {
      index: i,
      address,
      symbol: known?.symbol ?? null,
      name: known?.name ?? null,
      category: known ? quoteCategory(known) : null,
      allowed,
      decimals,
      presets: [p0, p1, p2].map((amount, preset) => ({
        preset,
        amount,
        amountFormatted: fmtUnits(amount, decimals),
      })),
      inSdkRegistry: known !== undefined,
    };
  });
  const enabled = quotes.filter((q) => q.allowed);
  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl: session.rpcUrl,
    blockNumber: session.blockNumber,
    factory,
    allowedQuoteCount: count,
    enabledCount: enabled.length,
    quotes,
  };
  const text =
    header(session, "OKPad quote pairs") +
    `DirectLaunchFactory ${factory}: allowedQuoteCount=${count}, enabled=${enabled.length}\n\n` +
    table(
      ["#", "Symbol", "Category", "Address", "Dec", "Enabled", "Preset 0", "Preset 1", "Preset 2"],
      quotes.map((q) => [
        String(q.index),
        q.symbol ?? "(unknown)",
        q.category ?? "-",
        q.address,
        String(q.decimals),
        q.allowed ? "yes" : "no",
        ...q.presets.map((p) => p.amountFormatted),
      ]),
    );
  return { data, text };
}

// ---------------------------------------------------------------------------
// tokens / token
// ---------------------------------------------------------------------------

interface TokenInfoStruct {
  token: Address;
  creator: Address;
  feeRecipient: Address;
  name: string;
  symbol: string;
  metadataURI: string;
  createdAt: bigint;
  pool: Address;
  positionId: bigint;
  startingMcOkb: bigint;
  tokenIsToken0: boolean;
  quote: Address;
  startingMc: bigint;
  extraTaxBps: number;
  quoteDecimals: number;
}

async function readTokenDetail(session: RpcSession, token: Address, suite?: ProtocolSuite) {
  const { client } = session;
  const tokenSuite = suite ?? (await suiteForToken(token, client));
  const info = (await client.readContract({
    address: tokenSuite.factory,
    abi: directLaunchFactoryAbi,
    functionName: "getTokenInfo",
    args: [token],
  })) as TokenInfoStruct;
  const [lockerPositionId, predictedPool, deployedPool] = await Promise.all([
    client.readContract({ address: tokenSuite.lpLocker, abi: lpLockerAbi, functionName: "positionOf", args: [token] }),
    client.readContract({
      address: tokenSuite.dividendFactory,
      abi: holderDividendFactoryAbi,
      functionName: "predictPool",
      args: [token],
    }),
    client.readContract({
      address: tokenSuite.dividendFactory,
      abi: holderDividendFactoryAbi,
      functionName: "poolOf",
      args: [token],
    }),
  ]);
  const lpNftOwner =
    info.positionId === 0n
      ? null
      : await client.readContract({
          address: A.NonfungiblePositionManager,
          abi: positionManagerOwnerAbi,
          functionName: "ownerOf",
          args: [info.positionId],
        });
  const lpLocked =
    info.positionId !== 0n && lockerPositionId === info.positionId && same(lpNftOwner, tokenSuite.lpLocker);
  const quote = quoteByAddress(info.quote);
  const dividendsEnabled = same(info.feeRecipient, predictedPool);
  return {
    suite: tokenSuite,
    info,
    lockerPositionId,
    lpNftOwner,
    lpLocked,
    predictedPool,
    deployedPool: same(deployedPool, ZERO_ADDRESS) ? null : deployedPool,
    quote,
    dividendsEnabled,
  };
}

export async function cmdTokens(flags: Flags, opts: GlobalOptions): Promise<CommandResult> {
  const limit = flags.limit === undefined ? undefined : parseIntFlag(flags.limit, "--limit");
  const session = await connectReadOnly(opts.rpc);
  const { client } = session;
  // Current suite first, then earlier suites, so tokens launched before a suite switch stay listed.
  const suites: ProtocolSuite[] = [
    {
      label: "current",
      legacy: false,
      factory: A.DirectLaunchFactory,
      feeRouter: A.FeeRouter,
      lpLocker: A.LpLocker,
      taxRouter: A.TaxRouter,
      dividendFactory: A.HolderDividendFactory,
      deployBlock: A.deployBlock,
    },
    ...legacySuites(),
  ];
  const counts = await Promise.all(
    suites.map((suite) => client.readContract({ address: suite.factory, abi: directLaunchFactoryAbi, functionName: "tokenCount" })),
  );
  // --limit counts over all suites and is applied before any token is read, so a short list stays quick.
  let left = limit ?? Infinity;
  const takes = counts.map((count) => {
    const take = Math.min(Number(count), left);
    left -= take;
    return take;
  });
  const perSuite = await Promise.all(
    suites.map(async (suite, s) => {
      const n = Number(counts[s]!);
      // Newest first within the suite.
      const indices = Array.from({ length: takes[s]! }, (_, k) => n - 1 - k);
      const addresses = await Promise.all(
        indices.map((i) =>
          client.readContract({ address: suite.factory, abi: directLaunchFactoryAbi, functionName: "tokenAt", args: [BigInt(i)] }),
        ),
      );
      const details = await Promise.all(addresses.map((t) => readTokenDetail(session, t, suite)));
      return { suite, rows: details.map((d, k) => ({ index: indices[k]!, d })) };
    }),
  );
  const total = counts.reduce((sum, count) => sum + count, 0n);
  const shown = perSuite.flatMap((s) => s.rows);
  const details = shown.map((row) => row.d);
  const tokens = shown.map(({ index, d }) => ({
    index,
    suite: d.suite.label,
    token: d.info.token,
    name: d.info.name,
    symbol: d.info.symbol,
    creator: d.info.creator,
    feeRecipient: d.info.feeRecipient,
    createdAt: d.info.createdAt,
    createdAtIso: isoTime(d.info.createdAt),
    pool: d.info.pool,
    positionId: d.info.positionId,
    lpLocked: d.lpLocked,
    quote: { address: d.info.quote, symbol: d.quote?.symbol ?? null, decimals: d.info.quoteDecimals },
    extraTaxBps: d.info.extraTaxBps,
    startingMc: d.info.startingMc,
    holderDividendsEnabled: d.dividendsEnabled,
  }));
  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl: session.rpcUrl,
    blockNumber: session.blockNumber,
    factory: A.DirectLaunchFactory,
    tokenCount: total,
    returned: tokens.length,
    order: "newest-first",
    tokens,
  };
  const text =
    header(session, "OKPad launched tokens") +
    `DirectLaunchFactory ${A.DirectLaunchFactory}: tokenCount=${total}, showing ${tokens.length} (newest first)\n\n` +
    (tokens.length === 0
      ? "No tokens launched yet."
      : table(
          ["#", "Symbol", "Token", "Quote", "Tax bps", "LP locked", "Dividends", "Created (UTC)"],
          tokens.map((t) => [
            String(t.index),
            t.symbol,
            t.token,
            t.quote.symbol ?? shortAddr(t.quote.address),
            String(t.extraTaxBps),
            t.lpLocked ? "yes" : "no",
            t.holderDividendsEnabled ? "100% holders" : "creator",
            t.createdAtIso,
          ]),
        ));
  return { data, text };
}

export async function cmdToken(positional: string | undefined, opts: GlobalOptions): Promise<CommandResult> {
  const token = requireAddress(positional, "token address");
  const session = await connectReadOnly(opts.rpc);
  const launchSuite = await findTokenSuite(token, session.client);
  const isLaunch = launchSuite !== null;
  if (!isLaunch) {
    return {
      data: { chainId: XLAYER_MAINNET_CHAIN_ID, rpcUrl: session.rpcUrl, blockNumber: session.blockNumber, token, isLaunchToken: false },
      text: header(session, "OKPad token") + `${token} was not launched through DirectLaunchFactory ${A.DirectLaunchFactory}.`,
      exitCode: 1,
    };
  }
  const d = await readTokenDetail(session, token, launchSuite ?? undefined);
  const i = d.info;
  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl: session.rpcUrl,
    blockNumber: session.blockNumber,
    isLaunchToken: true,
    token: i.token,
    name: i.name,
    symbol: i.symbol,
    metadataURI: i.metadataURI,
    creator: i.creator,
    feeRecipient: i.feeRecipient,
    createdAt: i.createdAt,
    createdAtIso: isoTime(i.createdAt),
    pool: {
      address: i.pool,
      tokenIsToken0: i.tokenIsToken0,
      positionId: i.positionId,
    },
    suite: d.suite.label,
    launchFactory: d.suite.factory,
    lpLock: {
      locker: d.suite.lpLocker,
      lockerPositionId: d.lockerPositionId,
      lpNftOwner: d.lpNftOwner,
      locked: d.lpLocked,
    },
    quote: {
      address: i.quote,
      symbol: d.quote?.symbol ?? null,
      name: d.quote?.name ?? null,
      decimals: i.quoteDecimals,
      category: d.quote ? quoteCategory(d.quote) : null,
    },
    tax: {
      extraTaxBps: i.extraTaxBps,
      extraTaxPercent: i.extraTaxBps / 100,
      appliesTo: "buys and sells via TaxRouter",
    },
    startingMc: i.startingMc,
    startingMcFormatted: fmtUnits(i.startingMc, i.quoteDecimals),
    startingMcOkb: i.startingMcOkb,
    holderDividends: {
      enabled: d.dividendsEnabled,
      predictedPool: d.predictedPool,
      deployedPool: d.deployedPool,
    },
  };
  const text =
    header(session, `OKPad token ${i.symbol}`) +
    kv([
      ["Name", `${i.name} (${i.symbol})`],
      ["Token", i.token],
      ["Creator", i.creator],
      ["Fee recipient", i.feeRecipient],
      ["Created", `${isoTime(i.createdAt)} (${i.createdAt})`],
      ["Metadata URI", i.metadataURI || "(none)"],
      ["Pool", `${i.pool} (token is token${i.tokenIsToken0 ? "0" : "1"})`],
      ["LP NFT id", i.positionId.toString()],
      ["LP locked", `${d.lpLocked ? "yes" : "no"} (LpLocker ${d.suite.lpLocker} holds position ${d.lockerPositionId}; NFT owner ${d.lpNftOwner ?? "n/a"})`],
      ["Quote", `${d.quote?.symbol ?? "(unknown)"} ${i.quote} (${i.quoteDecimals} decimals)`],
      ["Extra tax", `${i.extraTaxBps} bps (${i.extraTaxBps / 100}%) on buys and sells`],
      ["Starting MC", `${fmtUnits(i.startingMc, i.quoteDecimals)} ${d.quote?.symbol ?? "quote"}`],
      ["Holder dividends", `${d.dividendsEnabled ? "enabled (100% of creator share to holders)" : "disabled (creator share to fee recipient)"}; predicted pool ${d.predictedPool}; deployed ${d.deployedPool ?? "no"}`],
    ]);
  return { data, text };
}

// ---------------------------------------------------------------------------
// fee-router
// ---------------------------------------------------------------------------

export async function cmdFeeRouter(opts: GlobalOptions): Promise<CommandResult> {
  const session = await connectReadOnly(opts.rpc);
  const { client } = session;
  const fr = A.FeeRouter;
  const read = <T,>(functionName: string, args?: readonly unknown[]) =>
    client.readContract({ address: fr, abi: feeRouterAbi, functionName, ...(args ? { args } : {}) } as never) as Promise<T>;
  const [
    creatorBps,
    treasuryBps,
    buybackBps,
    denominator,
    platformTreasury,
    locker,
    taxRouter,
    wiringLocked,
    taxRouterLocked,
    mainToken,
    mainTokenLocked,
    pendingBuybackOKB,
    totalFeesCollected,
    totalCreatorFeesAccrued,
    totalTreasuryFeesAccrued,
    totalOkbSpentOnBuybacks,
    totalMainTokenBurned,
    treasuryFees,
  ] = await Promise.all([
    read<bigint>("CREATOR_BPS"),
    read<bigint>("TREASURY_BPS"),
    read<bigint>("BUYBACK_BPS"),
    read<bigint>("BPS_DENOMINATOR"),
    read<Address>("platformTreasury"),
    read<Address>("locker"),
    read<Address>("taxRouter"),
    read<boolean>("wiringLocked"),
    read<boolean>("taxRouterLocked"),
    read<Address>("mainToken"),
    read<boolean>("mainTokenLocked"),
    read<bigint>("pendingBuybackOKB"),
    read<bigint>("totalFeesCollected"),
    read<bigint>("totalCreatorFeesAccrued"),
    read<bigint>("totalTreasuryFeesAccrued"),
    read<bigint>("totalOkbSpentOnBuybacks"),
    read<bigint>("totalMainTokenBurned"),
    read<bigint>("treasuryFees"),
  ]);
  const quoteCount = await client.readContract({
    address: A.DirectLaunchFactory,
    abi: directLaunchFactoryAbi,
    functionName: "allowedQuoteCount",
  });
  const quoteAddrs = await Promise.all(
    Array.from({ length: Number(quoteCount) }, (_, i) =>
      client.readContract({ address: A.DirectLaunchFactory, abi: factoryQuoteAbi, functionName: "allowedQuotes", args: [BigInt(i)] }),
    ),
  );
  const quotePending = await Promise.all(
    quoteAddrs.map((q) =>
      client.readContract({ address: fr, abi: feeRouterAbi, functionName: "pendingBuybackQuote", args: [q] }),
    ),
  );
  const quoteDecimals = await Promise.all(
    quoteAddrs.map((q) => client.readContract({ address: A.DirectLaunchFactory, abi: factoryQuoteAbi, functionName: "quoteConfig", args: [q] })),
  );
  const quoteReserves = quoteAddrs
    .map((q, i) => ({
      quote: q,
      symbol: quoteByAddress(q)?.symbol ?? null,
      pendingBuyback: quotePending[i]!,
      pendingBuybackFormatted: fmtUnits(quotePending[i]!, quoteDecimals[i]![1]),
    }))
    .filter((r) => !same(r.quote, A.WOKB));
  const pct = (bps: bigint) => `${Number(bps) / 100}%`;
  const example = previewPartnerFeeSplit(10n ** 18n, false);
  const mainTokenSet = !same(mainToken, ZERO_ADDRESS);
  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl: session.rpcUrl,
    blockNumber: session.blockNumber,
    feeRouter: fr,
    splits: {
      creatorBps,
      treasuryBps,
      buybackBps,
      denominator,
      sumMatchesDenominator: creatorBps + treasuryBps + buybackBps === denominator,
    },
    links: { platformTreasury, locker, taxRouter, wiringLocked, taxRouterLocked },
    totals: {
      totalFeesCollected,
      totalCreatorFeesAccrued,
      totalTreasuryFeesAccrued,
      totalOkbSpentOnBuybacks,
      totalMainTokenBurned,
      treasuryFeesUnclaimed: treasuryFees,
    },
    buybackReserve: {
      pendingBuybackOKB,
      pendingBuybackOKBFormatted: formatUnits(pendingBuybackOKB, 18),
      quoteReserves,
      automatic: mainTokenLocked,
      status: mainTokenLocked
        ? "mainToken is locked; buyback reserves automatically buy back and burn the main token"
        : "mainToken is not locked; buyback reserves accumulate and will automatically buy back and burn once setAndLockMainToken() is called",
    },
    mainToken: {
      address: mainTokenSet ? mainToken : null,
      set: mainTokenSet,
      locked: mainTokenLocked,
      status: mainTokenLocked ? "locked" : mainTokenSet ? "set, not locked" : "unset",
    },
    exampleSplitOf1Okb: example,
  };
  const text =
    header(session, "OKPad FeeRouter") +
    kv([
      ["FeeRouter", fr],
      ["Split", `creator ${creatorBps} bps (${pct(creatorBps)}) / treasury ${treasuryBps} bps (${pct(treasuryBps)}) / buyback ${buybackBps} bps (${pct(buybackBps)}) of ${denominator}`],
      ["Platform treasury", platformTreasury],
      ["Locker", locker],
      ["TaxRouter", taxRouter],
      ["Wiring locked", `${wiringLocked ? "yes" : "no"} (tax router locked: ${taxRouterLocked ? "yes" : "no"})`],
      ["Total fees collected", `${fmtUnits(totalFeesCollected, 18)} OKB (${totalFeesCollected} wei)`],
      ["Creator accrued", `${fmtUnits(totalCreatorFeesAccrued, 18)} OKB`],
      ["Treasury accrued", `${fmtUnits(totalTreasuryFeesAccrued, 18)} OKB`],
      ["Treasury unclaimed", `${fmtUnits(treasuryFees, 18)} OKB`],
      ["Buyback reserve (OKB)", `${fmtUnits(pendingBuybackOKB, 18)} OKB pending (${pendingBuybackOKB} wei)`],
      ["Buyback spent", `${fmtUnits(totalOkbSpentOnBuybacks, 18)} OKB; main token burned ${fmtUnits(totalMainTokenBurned, 18)}`],
      ["Main token", `${mainTokenLocked ? "locked" : mainTokenSet ? "set, not locked" : "unset"} (${mainToken})`],
      ["Buyback status", data.buybackReserve.status],
    ]) +
    (quoteReserves.some((r) => r.pendingBuyback > 0n)
      ? "\n\nQuote buyback reserves:\n" +
        table(
          ["Quote", "Address", "Pending"],
          quoteReserves.filter((r) => r.pendingBuyback > 0n).map((r) => [r.symbol ?? "-", r.quote, r.pendingBuybackFormatted]),
        )
      : "\n\nQuote buyback reserves: none pending.");
  return { data, text };
}

// ---------------------------------------------------------------------------
// dividends
// ---------------------------------------------------------------------------

export async function cmdDividends(positional: string | undefined, opts: GlobalOptions): Promise<CommandResult> {
  const token = requireAddress(positional, "token address");
  const session = await connectReadOnly(opts.rpc);
  const { client } = session;
  // Pools of tokens from an earlier suite live on that suite's dividend factory and FeeRouter.
  const tokenSuite = await suiteForToken(token, client);
  const hdf = tokenSuite.dividendFactory;
  const suiteFeeRouter = tokenSuite.feeRouter;
  const [isLaunch, predictedPool, deployedPool, poolCount] = await Promise.all([
    client.readContract({ address: tokenSuite.factory, abi: directLaunchFactoryAbi, functionName: "isLaunchToken", args: [token] }),
    client.readContract({ address: hdf, abi: holderDividendFactoryAbi, functionName: "predictPool", args: [token] }),
    client.readContract({ address: hdf, abi: holderDividendFactoryAbi, functionName: "poolOf", args: [token] }),
    client.readContract({ address: hdf, abi: holderDividendFactoryAbi, functionName: "poolCount" }),
  ]);
  const feeRecipient = isLaunch
    ? await client.readContract({ address: tokenSuite.factory, abi: directLaunchFactoryAbi, functionName: "feeRecipientOf", args: [token] })
    : null;
  const deployed = !same(deployedPool, ZERO_ADDRESS);
  let poolState: {
    launchToken: Address;
    rewardAsset: Address;
    totalEligibleSupply: bigint;
    lastRoundAmount: bigint;
    undistributed: bigint;
    uncollectedFeeRouter: bigint;
    waitingForNextRound: bigint;
    minRoundReward: bigint;
    totalReceived: bigint;
    totalClaimed: bigint;
    roundsPaid: bigint | null;
    earliestClose: bigint | null;
    lastRoundClosedAt: bigint | null;
    parkedStream: ParkedReleaseStream | null;
  } | null = null;
  if (deployed) {
    const [launchToken, rewardAsset, totalEligibleSupply, stream, roundsPaid, curRound, minRoundReward] = await Promise.all([
      client.readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "launchToken" }),
      client.readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "rewardAsset" }),
      client.readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "totalEligibleSupply" }),
      client.readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "streamInfo" }),
      client
        .readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "roundCount" })
        .catch(() => null),
      client
        .readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "currentRoundInfo" })
        .catch(() => null),
      client
        .readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "minRoundReward" })
        .catch(() => 0n),
    ]);
    const uncollectedFeeRouter = await (rewardAsset === ZERO_ADDRESS
      ? client.readContract({ address: suiteFeeRouter, abi: feeRouterAbi, functionName: "creatorFees", args: [deployedPool] })
      : client.readContract({
          address: suiteFeeRouter,
          abi: feeRouterAbi,
          functionName: "creatorFeesQuote",
          args: [deployedPool, rewardAsset],
        })
    ).catch(() => 0n);
    const lastRoundSnapshot =
      roundsPaid && roundsPaid > 0n
        ? await client
            .readContract({ address: deployedPool, abi: holderDividendPoolAbi, functionName: "roundInfo", args: [roundsPaid] })
            .catch(() => null)
        : null;
    const undistributed = curRound ? curRound[4] : stream[6];
    const parkedStream = await getParkedReleaseStream(deployedPool, { client });
    poolState = {
      launchToken,
      rewardAsset,
      totalEligibleSupply,
      lastRoundAmount: lastRoundSnapshot ? lastRoundSnapshot[5] : curRound ? curRound[5] : stream[2],
      undistributed,
      uncollectedFeeRouter,
      // V1.6: include the part of the parked-release stream that has vested since the last syncRewards().
      waitingForNextRound: undistributed + uncollectedFeeRouter + (parkedStream?.vestedNotSynced ?? 0n),
      minRoundReward,
      totalReceived: stream[7],
      totalClaimed: stream[8],
      roundsPaid,
      earliestClose: curRound ? BigInt(curRound[2]) : BigInt(stream[5]),
      lastRoundClosedAt: lastRoundSnapshot ? BigInt(lastRoundSnapshot[3]) : curRound ? BigInt(curRound[6]) : null,
      parkedStream,
    };
  }
  const enabled = feeRecipient !== null && same(feeRecipient, predictedPool);
  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    rpcUrl: session.rpcUrl,
    blockNumber: session.blockNumber,
    holderDividendFactory: hdf,
    factoryPoolCount: poolCount,
    token,
    isLaunchToken: isLaunch,
    feeRecipient,
    predictedPool,
    deployedPool: deployed ? deployedPool : null,
    poolDeployed: deployed,
    holderDividendsEnabled: enabled,
    mode: enabled ? "100% of the 70% creator share to holders" : "creator share to the creator fee recipient",
    pool: poolState,
  };
  const text =
    header(session, "OKPad holder dividends") +
    kv([
      ["Token", `${token}${isLaunch ? "" : " (not launched through DirectLaunchFactory)"}`],
      ["HolderDividendFactory", `${hdf} (poolCount ${poolCount})`],
      ["Fee recipient", feeRecipient ?? "n/a"],
      ["Predicted pool", predictedPool],
      ["Deployed pool", deployed ? deployedPool : "no"],
      ["100% to holders", enabled ? "yes" : "no"],
      ["Mode", data.mode],
      ...(poolState
        ? ([
            ["Fee sharing", enabled ? "on" : "off"],
            ["Payout", "automatic to holders, paid in rounds based on how much and how long they hold; no staking"],
            ["Reward asset", poolState.rewardAsset === ZERO_ADDRESS ? "OKB (native)" : poolState.rewardAsset],
            ["Rounds paid", poolState.roundsPaid !== null ? poolState.roundsPaid.toString() : "unavailable"],
            ["Last round", fmtUnits(poolState.lastRoundAmount, 18)],
            [
              "Waiting for next round",
              fmtUnits(poolState.waitingForNextRound, 18) +
                (poolState.uncollectedFeeRouter > 0n
                  ? ` (${fmtUnits(poolState.undistributed, 18)} in pool + ${fmtUnits(poolState.uncollectedFeeRouter, 18)} in FeeRouter)`
                  : ""),
            ],
            ...(poolState.parkedStream && poolState.parkedStream.active
              ? ([
                  [
                    "Streaming over 24h",
                    fmtUnits(poolState.parkedStream.remaining + poolState.parkedStream.pendingNotification, 18) +
                      (poolState.parkedStream.remaining > 0n
                        ? " (" + fmtStreamRemaining(poolState.parkedStream.secondsRemaining) + " left in the current stream)"
                        : "") +
                      (poolState.parkedStream.pendingNotification > 0n
                        ? " (" + fmtUnits(poolState.parkedStream.pendingNotification, 18) + " starts streaming at the next fee sync)"
                        : ""),
                  ],
                ] as [string, string][])
              : []),
            ["Min round reward", fmtUnits(poolState.minRoundReward, 18)],
            ["Fee collection", "pool.syncRewards() only (gas >= 2,000,000; only the pool may collect LP fees on dividend tokens)"],
            ["Received by pool", fmtUnits(poolState.totalReceived, 18)],
            ["Paid to holders", fmtUnits(poolState.totalClaimed, 18)],
            ["Eligible supply", fmtUnits(poolState.totalEligibleSupply, 18) + " tokens"],
          ] as [string, string][])
        : []),
    ]);
  return { data, text };
}

// ---------------------------------------------------------------------------
// v2-validate
// ---------------------------------------------------------------------------

const ANTI_SNIPE_ALIASES: Record<string, "Off" | "Fast3s" | "Medium20s" | "Slow60s"> = {
  off: "Off",
  "0": "Off",
  "3s": "Fast3s",
  fast3s: "Fast3s",
  "1": "Fast3s",
  "20s": "Medium20s",
  medium20s: "Medium20s",
  "2": "Medium20s",
  "60s": "Slow60s",
  slow60s: "Slow60s",
  "3": "Slow60s",
};

/** Placeholder launch token used only for offline validation when --launch-token is not given. */
const PLACEHOLDER_LAUNCH_TOKEN: Address = "0x0000000000000000000000000000000000000001";
const DEFAULT_TICK_SPACING = 60;
const DEFAULT_SQRT_PRICE_X96 = 2n ** 96n;

export function cmdV2Validate(flags: Flags): CommandResult {
  const rawMode = stringFlag(flags, "anti-snipe");
  if (rawMode === undefined) throw new CliError("--anti-snipe <off|3s|20s|60s> is required");
  const mode = ANTI_SNIPE_ALIASES[rawMode.trim().toLowerCase()];
  if (!mode) throw new CliError(`--anti-snipe must be one of off, 3s, 20s, 60s; got "${rawMode}"`);
  if (flags["buy-tax-bps"] === undefined) throw new CliError("--buy-tax-bps <n> is required");
  if (flags["sell-tax-bps"] === undefined) throw new CliError("--sell-tax-bps <n> is required");
  const buyTaxBps = parseIntFlag(flags["buy-tax-bps"], "--buy-tax-bps");
  const sellTaxBps = parseIntFlag(flags["sell-tax-bps"], "--sell-tax-bps");
  const holderDividendsEnabled = flags["holder-dividends"] === true;
  const baseFeePips = parseIntFlag(flags["base-fee-pips"], "--base-fee-pips", 3000);
  const launchFeePips = parseIntFlag(flags["launch-fee-pips"], "--launch-fee-pips", mode === "Off" ? baseFeePips : 500000);
  const launchToken = flags["launch-token"] === undefined ? PLACEHOLDER_LAUNCH_TOKEN : requireAddress(stringFlag(flags, "launch-token"), "--launch-token");
  const quote = resolveQuote(stringFlag(flags, "quote"));
  const tickSpacing = parseIntFlag(flags["tick-spacing"], "--tick-spacing", DEFAULT_TICK_SPACING);
  const sqrtPriceX96 = parseUintFlag(flags["sqrt-price-x96"], "--sqrt-price-x96", DEFAULT_SQRT_PRICE_X96);

  const config: V2LaunchConfig = {
    launchToken,
    quoteToken: quote.address,
    buyTaxBps,
    sellTaxBps,
    baseFeePips,
    launchFeePips,
    tickSpacing,
    sqrtPriceX96,
    antiSnipeMode: mode,
    holderDividendsEnabled,
  };
  const result = validateV2LaunchConfig(config);

  let curve: { elapsedSeconds: number; effectiveFeePips: number; effectiveFeePercent: number }[] = [];
  let duration = 0;
  let curveError: string | null = null;
  try {
    duration = antiSnipeDuration(mode);
    const steps = duration === 0 ? [0, 1] : [...new Set([0, ...Array.from({ length: 4 }, (_, k) => Math.round((duration * (k + 1)) / 4)), duration + 1])];
    curve = steps.map((t) => {
      const c = computeAntiSnipeFee({ antiSnipeMode: mode, baseFeePips, launchFeePips, elapsedSeconds: t });
      return { elapsedSeconds: t, effectiveFeePips: c.effectiveFeePips, effectiveFeePercent: c.effectiveFeePercent };
    });
  } catch (err) {
    curveError = err instanceof Error ? err.message : String(err);
  }

  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    ok: result.ok,
    errors: result.errors,
    input: {
      antiSnipe: rawMode,
      antiSnipeMode: mode,
      buyTaxBps,
      sellTaxBps,
      holderDividendsEnabled,
      baseFeePips,
      launchFeePips,
      launchToken,
      launchTokenIsPlaceholder: flags["launch-token"] === undefined,
      quoteToken: quote.address,
      quoteSymbol: quote.symbol,
      tickSpacing,
      sqrtPriceX96,
    },
    antiSnipe: {
      mode,
      durationSeconds: duration,
      antiMevWindowSeconds: antiMevWindow(mode),
      baseFeePips,
      launchFeePips: mode === "Off" ? baseFeePips : launchFeePips,
      units: "Uniswap V4 pips (1e-6): 10000 pips = 1%",
      curve,
      curveError,
    },
    moduleFlags: result.moduleFlags ?? null,
    resolvedParams: result.params ?? null,
    holderDividendsRule:
      "Binary: --holder-dividends routes 100% of the 70% creator share to the token's HolderDividendPool; otherwise 100% goes to the creator fee recipient.",
    feeSplitPreview: previewPartnerFeeSplit(10n ** 18n, holderDividendsEnabled),
  };
  const lines = [
    `OKPad V2 launch config: ${result.ok ? "VALID" : "INVALID"}`,
    kv([
      ["Anti-snipe", `${mode} (${duration}s decay window)`],
      ["Buy tax", `${buyTaxBps} bps`],
      ["Sell tax", `${sellTaxBps} bps`],
      ["Holder dividends", holderDividendsEnabled ? "on: 100% of the 70% creator share to holders" : "off: 70% creator share to creator"],
      ["LP fee", `base ${baseFeePips} pips, launch ${mode === "Off" ? baseFeePips : launchFeePips} pips`],
      ["Quote", `${quote.symbol ?? ""} ${quote.address}`.trim()],
    ]),
  ];
  if (!result.ok) lines.push("", "Errors:", ...result.errors.map((e) => `  - ${e}`));
  if (curve.length > 0) {
    lines.push(
      "",
      "Anti-snipe decay curve (LP fee vs seconds since launch):",
      table(
        ["Seconds", "Fee (pips)", "Fee (%)"],
        curve.map((c) => [String(c.elapsedSeconds), String(c.effectiveFeePips), String(c.effectiveFeePercent)]),
      ),
    );
  } else if (curveError) {
    lines.push("", `Decay curve unavailable: ${curveError}`);
  }
  return { data, text: lines.join("\n"), exitCode: result.ok ? 0 : 2 };
}

// ---------------------------------------------------------------------------
// launch --dry-run
// ---------------------------------------------------------------------------

export async function cmdLaunch(flags: Flags, opts: GlobalOptions): Promise<CommandResult> {
  if (flags["dry-run"] !== true) {
    throw new CliError(
      "okpad launch only supports --dry-run: it builds unsigned calldata and never signs or broadcasts. Re-run with --dry-run.",
    );
  }
  const name = stringFlag(flags, "name");
  const symbol = stringFlag(flags, "symbol");
  if (!name) throw new CliError("--name <token name> is required");
  if (!symbol) throw new CliError("--symbol <token symbol> is required");
  const metadataURI = stringFlag(flags, "metadata-uri") ?? "";
  const presetNum = parseIntFlag(flags.preset, "--preset", 0);
  if (presetNum < 0 || presetNum > 2) throw new CliError("--preset must be 0, 1, or 2");
  const preset = presetNum as 0 | 1 | 2;
  // A guessable salt lets someone create the pool first and make the launch revert, so the default is random.
  const saltRaw = stringFlag(flags, "salt") ?? `0x${randomBytes(32).toString("hex")}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(saltRaw)) throw new CliError("--salt must be a 0x-prefixed 32-byte hex value");
  const salt = saltRaw as Hex;
  const quote = resolveQuote(stringFlag(flags, "quote"));
  const extraTaxBps = parseIntFlag(flags["extra-tax-bps"], "--extra-tax-bps", 0);
  const minTokensOut = parseUintFlag(flags["min-tokens-out"], "--min-tokens-out", 0n);
  const quoteBuyAmount = parseUintFlag(flags["quote-buy-amount"], "--quote-buy-amount", 0n);
  const initialOkbBuyWei = parseUintFlag(flags["initial-okb-buy-wei"], "--initial-okb-buy-wei", 0n);
  const holderDividends = flags["holder-dividends"] === true;
  const creator = flags.creator === undefined ? undefined : requireAddress(stringFlag(flags, "creator"), "--creator");
  let feeRecipient = flags["fee-recipient"] === undefined ? undefined : requireAddress(stringFlag(flags, "fee-recipient"), "--fee-recipient");
  if (holderDividends && feeRecipient) {
    throw new CliError("--holder-dividends and --fee-recipient cannot be combined: holder dividends set the fee recipient to the HolderDividendFactory");
  }

  const notes: string[] = [];
  const pair = quoteByAddress(quote.address);
  if (pair?.kind === "coin") notes.push(pairCoinNote(pair.symbol));
  let predicted: { creator: Address; token: Address; dividendPool: Address } | null = null;
  let liveQuoteAllowed: boolean | null = null;
  let launchFeeWei = LAUNCH_FEE_WEI;
  let rpcUrl: string | null = null;

  if (creator || flags["check-live"] === true) {
    const session = await connectReadOnly(opts.rpc);
    rpcUrl = session.rpcUrl;
    const [cfg, fee] = await Promise.all([
      session.client.readContract({ address: A.DirectLaunchFactory, abi: factoryQuoteAbi, functionName: "quoteConfig", args: [quote.address] }),
      session.client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "launchFeeOKB" }),
    ]);
    liveQuoteAllowed = cfg[0];
    launchFeeWei = fee;
    if (!liveQuoteAllowed) throw new CliError(`Quote ${quote.address} is not enabled on DirectLaunchFactory right now`);
    if (creator) {
      const token = await session.client.readContract({
        address: A.DirectLaunchFactory,
        abi: predictTokenAbi,
        functionName: "predictToken",
        args: [creator, name, symbol, salt],
      });
      const dividendPool = await session.client.readContract({
        address: A.HolderDividendFactory,
        abi: holderDividendFactoryAbi,
        functionName: "predictPool",
        args: [token],
      });
      predicted = { creator, token, dividendPool };
    }
  } else {
    notes.push("Offline dry-run: quote checked against the @okpad/sdk registry; pass --check-live to verify it on-chain.");
  }
  let dividendFactory: Address | null = null;
  if (holderDividends) {
    dividendFactory = A.HolderDividendFactory;
    if (rpcUrl) {
      const session = await connectReadOnly(opts.rpc);
      try {
        const [liveFactory, locked] = await Promise.all([
          session.client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "dividendFactory" }),
          session.client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "dividendFactoryLocked" }),
        ]);
        if (liveFactory.toLowerCase() !== ZERO_ADDRESS) dividendFactory = liveFactory;
        if (!locked) notes.push("DirectLaunchFactory.dividendFactoryLocked() is false: the dividend factory is not attached yet, so this launch would not route fees to a dividend pool.");
      } catch {
        notes.push("Could not read DirectLaunchFactory.dividendFactory(); using the configured HolderDividendFactory address.");
      }
    }
    feeRecipient = dividendFactory;
    notes.push("Holder dividends: feeRecipient is the HolderDividendFactory, so the launch deploys and attaches the token's HolderDividendPool atomically; 100% of the 70% creator share goes to holders.");
  }

  let call;
  try {
    call = encodeLaunchQuotedCall({
      name,
      symbol,
      metadataURI,
      feeRecipient,
      preset,
      salt,
      minTokensOut,
      quote: quote.address,
      extraTaxBps,
      quoteBuyAmount,
      initialOkbBuyWei,
      launchFeeWei,
    });
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 2);
  }

  const data = {
    chainId: XLAYER_MAINNET_CHAIN_ID,
    dryRun: true,
    signed: false,
    broadcast: false,
    rpcUrl,
    transaction: {
      to: call.to,
      toContract: "DirectLaunchFactory",
      data: call.data,
      value: call.value,
      valueOKB: formatUnits(call.value, 18),
      chainId: XLAYER_MAINNET_CHAIN_ID,
    },
    function: "launchQuoted",
    params: {
      name,
      symbol,
      metadataURI,
      feeRecipient: feeRecipient ?? ZERO_ADDRESS,
      feeRecipientNote: feeRecipient ? null : "address(0): DirectLaunchFactory defaults the fee recipient to the creator",
      preset,
      salt,
      minTokensOut,
      quote: quote.address,
      quoteSymbol: quote.symbol,
      extraTaxBps,
      quoteBuyAmount,
      initialOkbBuyWei,
    },
    launchFeeWei,
    liveQuoteAllowed,
    predicted,
    holderDividendsEnabled: holderDividends,
    dividendFactory,
    notes,
  };
  const text = [
    "OKPad launch dry-run (unsigned — nothing was signed or broadcast)",
    kv([
      ["Target", `${call.to} (DirectLaunchFactory)`],
      ["Chain", `X Layer Mainnet (${XLAYER_MAINNET_CHAIN_ID})`],
      ["Value", `${call.value} wei (${formatUnits(call.value, 18)} OKB)`],
      ["Function", "launchQuoted"],
      ["Name / symbol", `${name} / ${symbol}`],
      ["Quote", `${quote.symbol ?? ""} ${quote.address}`.trim()],
      ["Preset", String(preset)],
      ["Extra tax", `${extraTaxBps} bps`],
      ["Fee recipient", `${feeRecipient ?? ZERO_ADDRESS}${feeRecipient ? "" : " (defaults to creator)"}`],
      ["Salt", salt],
      ...(predicted ? ([["Predicted token", predicted.token], ["Predicted dividend pool", predicted.dividendPool]] as [string, string][]) : []),
      ["Calldata", call.data],
    ]),
    ...notes.map((n) => `Note: ${n}`),
  ].join("\n");
  return { data, text };
}

const predictTokenAbi = [
  {
    type: "function",
    name: "predictToken",
    stateMutability: "view",
    inputs: [
      { name: "creator", type: "address" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

function fmtStreamRemaining(seconds: bigint): string {
  const total = seconds > 0n ? Number(seconds) : 0;
  if (total <= 0) return "under a minute";
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours === 0) return mins === 0 ? "under a minute" : mins + "m";
  return mins > 0 ? hours + "h " + mins + "m" : hours + "h";
}
