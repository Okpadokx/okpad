/**
 * Creator launch buy and current holdings (plan item 22).
 *
 * The launch transaction can include an initial buy by the creator. The factory emits
 * InitialBuy (OKB pairs) or InitialQuoteBuy (ERC-20 quote pairs) in that transaction.
 * The launch block is found by binary search on block timestamps using the token's
 * on-chain createdAt, then the factory logs in a small window around it are decoded.
 */
import {
  decodeEventLog,
  erc20Abi,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { launchpadAbi } from "./abi";
import { ALL_SUITES } from "./suites";

const INITIAL_BUY_EVENTS = [
  parseAbiItem("event InitialBuy(address indexed token, address indexed buyer, uint256 okbIn, uint256 tokensOut)"),
  parseAbiItem("event InitialQuoteBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 tokensOut)"),
] as const;

const TOKEN_LAUNCHED = parseAbiItem(
  "event TokenLaunched(address indexed token, address indexed creator, address indexed feeRecipient, address pool, uint256 positionId, uint256 startingMcOkb, string name, string symbol, string metadataURI)",
);

export interface CreatorHoldings {
  token: Address;
  creator: Address;
  /** True when the launch transaction included a creator buy. */
  boughtAtLaunch: boolean;
  /** Tokens the creator received from the launch buy (0 when there was none). */
  launchBuyTokens: string;
  /** Amount paid for the launch buy, in the quote asset's smallest unit. */
  launchBuyPaid: string;
  launchTxHash: Hex | null;
  /** Creator's current token balance. */
  currentBalance: string;
  totalSupply: string;
  /** Share of total supply the creator holds now, in basis points. */
  currentShareBps: number;
  /** Share of total supply bought at launch, in basis points. */
  launchBuyShareBps: number;
}

/** First block whose timestamp is >= target, searched between lo and hi. */
export async function findBlockAtOrAfter(
  client: Pick<PublicClient, "getBlock">,
  target: bigint,
  lo: bigint,
  hi: bigint,
): Promise<bigint> {
  let low = lo;
  let high = hi;
  while (low < high) {
    const mid = (low + high) / 2n;
    const block = await client.getBlock({ blockNumber: mid });
    if (block.timestamp < target) low = mid + 1n;
    else high = mid;
  }
  return low;
}

function bps(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 1_000_000n) / total) / 100;
}

const cache = new Map<string, { value: CreatorHoldings; expires: number }>();
const CACHE_MS = 15_000;

export async function readCreatorHoldings(
  client: PublicClient,
  token: Address,
  options: { factory?: Address; deployBlock?: bigint } = {},
): Promise<CreatorHoldings> {
  const suites: readonly { factory: Address; deployBlock: bigint }[] = options.factory
    ? [{ factory: options.factory, deployBlock: ALL_SUITES[0].deployBlock }]
    : ALL_SUITES;
  for (const suite of suites) {
    const cached = cache.get(suite.factory.toLowerCase() + ":" + token.toLowerCase());
    if (cached && cached.expires > Date.now()) return cached.value;
  }

  // Unknown tokens revert on a factory, so try the current suite first, then earlier ones.
  let found: { suite: (typeof suites)[number]; info: { creator: Address; createdAt: bigint } } | null = null;
  let lastError: unknown = new Error("Token not found");
  for (const suite of suites) {
    try {
      const info = (await client.readContract({
        address: suite.factory,
        abi: launchpadAbi,
        functionName: "getTokenInfo",
        args: [token],
      })) as { creator: Address; createdAt: bigint };
      if (!info.creator || /^0x0{40}$/i.test(info.creator)) continue;
      found = { suite, info };
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!found) throw lastError;
  const { info } = found;
  const factory = found.suite.factory;
  const key = factory.toLowerCase() + ":" + token.toLowerCase();

  const latest = await client.getBlockNumber();
  const deployBlock = options.deployBlock ?? found.suite.deployBlock;
  const launchBlock = await findBlockAtOrAfter(client, info.createdAt, deployBlock, latest);
  const fromBlock = launchBlock > deployBlock + 3n ? launchBlock - 3n : deployBlock;
  const toBlock = launchBlock + 3n < latest ? launchBlock + 3n : latest;

  const launched = await client.getLogs({
    address: factory,
    event: TOKEN_LAUNCHED,
    args: { token },
    fromBlock,
    toBlock,
  });

  let boughtAtLaunch = false;
  let launchBuyTokens = 0n;
  let launchBuyPaid = 0n;
  let launchTxHash: Hex | null = launched[0]?.transactionHash ?? null;
  if (launched[0]) {
    const receipt = await client.getTransactionReceipt({ hash: launched[0].transactionHash });
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi: INITIAL_BUY_EVENTS, data: log.data, topics: log.topics });
        if (decoded.args.token.toLowerCase() !== token.toLowerCase()) continue;
        boughtAtLaunch = true;
        launchBuyTokens = decoded.args.tokensOut;
        launchBuyPaid = "okbIn" in decoded.args ? decoded.args.okbIn : decoded.args.quoteIn;
      } catch {
        /* not an initial buy event */
      }
    }
  }

  const [currentBalance, totalSupply] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [info.creator] }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "totalSupply" }),
  ]);

  const value: CreatorHoldings = {
    token,
    creator: info.creator,
    boughtAtLaunch,
    launchBuyTokens: launchBuyTokens.toString(),
    launchBuyPaid: launchBuyPaid.toString(),
    launchTxHash,
    currentBalance: currentBalance.toString(),
    totalSupply: totalSupply.toString(),
    currentShareBps: bps(currentBalance, totalSupply),
    launchBuyShareBps: bps(launchBuyTokens, totalSupply),
  };
  cache.set(key, { value, expires: Date.now() + CACHE_MS });
  return value;
}
