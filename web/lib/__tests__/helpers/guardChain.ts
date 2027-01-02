/**
 * A small X Layer for the guard's tests: JSON-RPC in, JSON-RPC out, for two generations of contracts.
 * The real site code and a real viem wallet client run against it, so the bytes a test sees are the
 * bytes a wallet would be asked to sign. Import after the environment is set.
 */
import { createWalletClient, custom, decodeFunctionData, encodeAbiParameters, encodeEventTopics, type Abi, type AbiFunction, type AbiParameter, type Address, type Hex, type WalletClient } from "viem";
import { erc20Abi, feeRouterAbi, holderDividendFactoryAbi, holderDividendPoolAbi, launchpadAbi, lpLockerAbi, multicall3Abi, poolAbi, quoterAbi, quoterPathAbi, swapRouterAbi, taxRouterAbi } from "../../abi.ts";
import { CHAINS } from "../../chains.ts";
import { QUOTE_ASSETS } from "../../quotes.ts";
import type { ProtocolSuite } from "../../suites.ts";

export const ME = "0x00000000000000000000000000000000000000C1" as Address;
export const THIEF = "0x000000000000000000000000000000000000dEaD" as Address;
export const WOKB = CHAINS.mainnet.wokb as Address;
export const ROUTER = CHAINS.mainnet.swapRouter02 as Address;
export const USDC = QUOTE_ASSETS.find((row) => row.symbol === "USDC")!;
export const XBTC = QUOTE_ASSETS.find((row) => row.symbol === "xBTC")!;
/** X Layer's clock in these tests, in seconds. */
export const CHAIN_TIME = 0x6b000000n;
export const HELD = 123_456_789_012_345_678_901n;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export type TestToken = { address: Address; symbol: string; quote: Address; quoteDecimals: number; tax: number; suite: ProtocolSuite; dividendPool: Address | null; pool: Address };

/** One token of each kind OKPad can launch, on one set of contracts. `lane` keeps addresses apart. */
export function tokensOf(suite: ProtocolSuite, lane: number): Record<"plain" | "tax" | "dividends" | "usdc" | "usdcTax" | "btc", TestToken> {
  const at = (n: number) => `0x${(lane * 0x1000 + n).toString(16).padStart(40, "0")}` as Address;
  const make = (n: number, symbol: string, quote: Address, quoteDecimals: number, tax: number, dividends = false): TestToken => ({
    address: at(n), symbol: symbol + lane, quote, quoteDecimals, tax, suite, dividendPool: dividends ? at(n + 0x100) : null, pool: at(n + 0x200),
  });
  return {
    plain: make(1, "PLAIN", WOKB, 18, 0),
    tax: make(2, "TAX", WOKB, 18, 200),
    dividends: make(3, "DIV", WOKB, 18, 0, true),
    usdc: make(4, "USD", USDC.address, 6, 0),
    usdcTax: make(5, "UTAX", USDC.address, 6, 300),
    btc: make(6, "BTC", XBTC.address, 8, 0),
  };
}

const ALL = [
  ...launchpadAbi, ...erc20Abi, ...swapRouterAbi, ...taxRouterAbi, ...lpLockerAbi, ...feeRouterAbi, ...holderDividendFactoryAbi, ...holderDividendPoolAbi, ...quoterAbi, ...quoterPathAbi, ...poolAbi,
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "getPool", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }], outputs: [{ type: "address" }] },
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] },
  { type: "function", name: "isLaunchToken", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }] },
].filter((row) => row.type === "function") as unknown as Abi;

function blank(type: AbiParameter): unknown {
  if (type.type.endsWith("[]")) return [];
  if (type.type === "tuple") return Object.fromEntries((type as unknown as { components: AbiParameter[] }).components.map((row) => [row.name, blank(row)]));
  if (type.type === "address") return ZERO;
  if (type.type === "bool") return false;
  if (type.type === "string") return "";
  if (type.type.startsWith("bytes")) return `0x${"00".repeat(Number(type.type.slice(5) || 0))}`;
  return /^u?int(8|16|24|32|40|48)$/.test(type.type) ? 0 : 0n;
}

class Revert extends Error {}
export type WalletAsk = { from: Address; to: Address; data: Hex; value: bigint; raw: Record<string, unknown> };
type Rpc = { method: string; params?: unknown[] };

export class GuardChain {
  /** Public nodes, OKPad's own /api/rpc, and the wallet's own node. */
  down = { nodes: false, site: false, wallet: false };
  /** Changes what OKPad's server answers, to play a hacked one. */
  siteLies: ((rpc: Rpc, honest: unknown) => unknown) | null = null;
  contractsId: unknown = null;
  metadata = "{}";
  /** Factories answer with zeros for a token they do not know, in place of refusing. */
  blankInfo = false;
  code = new Map<string, Hex>();
  /** Contracts a single test adds. Null passes the read on to the ones below. */
  more: ((to: string, data: Hex) => Hex | null) | null = null;
  chainId = 196;
  time = CHAIN_TIME;
  accounts: Address[] = [ME];
  allowances = new Map<string, bigint>();
  balances = new Map<string, bigint>();
  asked: WalletAsk[] = [];
  reads = { nodes: 0, site: 0, wallet: 0 };
  tokens: TestToken[];
  suites: readonly ProtocolSuite[];

  constructor(suites: readonly ProtocolSuite[], tokens: TestToken[]) {
    this.suites = suites;
    this.tokens = tokens;
    for (const address of [ROUTER, ...suites.flatMap((row) => [row.factory, row.feeRouter, row.lpLocker, row.taxRouter, row.dividendFactory]), ...tokens.flatMap((row) => (row.dividendPool ? [row.dividendPool] : []))]) {
      this.code.set(address.toLowerCase(), `0x60${address.slice(2).toLowerCase()}`);
    }
  }

  private read(to: string, data: Hex): Hex {
    if (to.toLowerCase() === "0xca11bde05977b3631167028862be2a173976ca11") {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      const rows = (args![0] as readonly { target: Address; callData: Hex }[]).map((row) => {
        try {
          return { success: true, returnData: this.read(row.target, row.callData) };
        } catch {
          return { success: false, returnData: "0x" as Hex };
        }
      });
      return encodeAbiParameters([{ type: "tuple[]", components: [{ name: "success", type: "bool" }, { name: "returnData", type: "bytes" }] }], [rows]);
    }
    const added = this.more?.(to.toLowerCase(), data);
    if (added) return added;
    const { functionName, args = [] } = decodeFunctionData({ abi: ALL, data }) as { functionName: string; args?: readonly unknown[] };
    const item = ALL.find((row) => row.type === "function" && row.name === functionName && row.inputs.length === args.length) as AbiFunction;
    const at = to.toLowerCase();
    const give = (...values: unknown[]) => encodeAbiParameters(item.outputs, values as never);
    const token = this.tokens.find((row) => row.address.toLowerCase() === at);
    const byPool = this.tokens.find((row) => row.dividendPool?.toLowerCase() === at || row.pool.toLowerCase() === at);
    const named = typeof args[0] === "string" ? this.tokens.find((row) => row.address.toLowerCase() === (args[0] as string).toLowerCase()) : undefined;
    switch (functionName) {
      case "getTokenInfo": {
        if (this.blankInfo) return give(blank(item.outputs[0]!));
        if (!named || named.suite.factory.toLowerCase() !== at) throw new Revert();
        return give({
          token: named.address, creator: ME, feeRecipient: named.dividendPool ?? ME, name: named.symbol + " coin", symbol: named.symbol, metadataURI: this.metadata, createdAt: 1_790_000_000n, pool: named.pool, positionId: 1n,
          startingMcOkb: 32n * 10n ** 18n, tokenIsToken0: true, quote: named.quote, startingMc: 32n * 10n ** 18n, extraTaxBps: named.tax, quoteDecimals: named.quoteDecimals,
        });
      }
      case "isLaunchToken": return give(Boolean(named && named.suite.factory.toLowerCase() === at));
      case "tokenCount": return give(BigInt(this.tokens.filter((row) => row.suite.factory.toLowerCase() === at).length));
      case "tokenAt": return give(this.tokens.filter((row) => row.suite.factory.toLowerCase() === at)[Number(args[0])]?.address ?? ZERO);
      case "launchFeeOKB": return give(10n ** 16n);
      case "poolOf": case "predictPool": return give(named && named.suite.dividendFactory.toLowerCase() === at ? (named.dividendPool ?? ZERO) : ZERO);
      case "launchToken": if (!byPool) throw new Revert(); return give(byPool.address);
      case "pendingRewards": return give(5n * 10n ** 16n);
      case "allowance": return give(this.allowances.get(`${at}:${(args[1] as string).toLowerCase()}`) ?? 0n);
      case "balanceOf": return give(this.balances.get(at) ?? HELD);
      case "totalSupply": return give(10n ** 27n);
      case "decimals": return give(token ? 18 : (QUOTE_ASSETS.find((row) => row.address.toLowerCase() === at)?.decimals ?? 18));
      case "creatorFees": return give(3n * 10n ** 17n);
      case "creatorFeesQuote": return give((args[1] as string).toLowerCase() === USDC.address.toLowerCase() ? 4_000_000n : 0n);
      case "quoteExactInputSingle": return give(((args[0] as { amountIn: bigint }).amountIn * 1_000n) / 7n, 2n ** 96n, 0, 0n);
      case "quoteExactInput": return give(((args[1] as bigint) * 1_000n) / 7n, [2n ** 96n], [0], 0n);
      case "slot0": return give(...item.outputs.map((row, i) => (i === 0 ? 14160672437088442034756227n : row.type === "bool" ? true : blank(row))));
      case "token0": return give(byPool?.address ?? ZERO);
      case "liquidity": return give(10n ** 20n);
      default: return item.outputs.length ? give(...item.outputs.map(blank)) : "0x";
    }
  }

  answer({ method, params = [] }: Rpc): unknown {
    switch (method) {
      case "eth_chainId": return "0xc4";
      case "eth_blockNumber": return "0x5000000";
      case "eth_gasPrice": case "eth_maxPriorityFeePerGas": return "0x1312d01";
      case "eth_estimateGas": this.read((params[0] as { to: string }).to, (params[0] as { data: Hex }).data); return "0x30d40";
      case "eth_getBalance": return "0x56bc75e2d63100000";
      case "eth_getCode": return this.code.get((params[0] as string).toLowerCase()) ?? "0x";
      case "eth_call": return this.read((params[0] as { to: string }).to, (params[0] as { data: Hex }).data);
      case "eth_getLogs": return [];
      case "eth_getBlockByNumber": return { number: "0x5000000", timestamp: `0x${this.time.toString(16)}`, baseFeePerGas: "0x1", transactions: [], hash: `0x${"b".repeat(64)}` };
      case "eth_getTransactionByHash": return { hash: params[0], blockNumber: "0x4ffffff", from: ME, input: "0x", nonce: "0x1", value: "0x0", gas: "0x1", type: "0x0" };
      case "eth_getTransactionReceipt":
        return { transactionHash: params[0], transactionIndex: "0x0", blockHash: `0x${"b".repeat(64)}`, blockNumber: "0x4ffffff", from: ME, to: ROUTER, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, logs: this.receiptLogs(Number(BigInt(params[0] as string))), logsBloom: `0x${"0".repeat(512)}`, status: "0x1", type: "0x0" };
      default: throw new Error("no " + method);
    }
  }

  /** A buy moves tokens in and a sale moves them out, so the page can say what happened. */
  private receiptLogs(nth: number): unknown[] {
    const ask = this.asked[nth - 1];
    if (!ask) return [];
    const token = this.tokens.find((row) => ask.data.toLowerCase().includes(row.address.slice(2).toLowerCase()));
    if (!token || ask.to.toLowerCase() === token.address.toLowerCase()) return [];
    const transfer = [{ type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256" }] }] as const;
    return [{ address: token.address, topics: encodeEventTopics({ abi: transfer, eventName: "Transfer", args: { from: token.pool, to: ME } }), data: encodeAbiParameters([{ type: "uint256" }], [10n ** 18n]), blockNumber: "0x4ffffff", transactionHash: `0x${"0".repeat(64)}`, transactionIndex: "0x0", blockHash: `0x${"b".repeat(64)}`, logIndex: "0x0", removed: false }];
  }

  reply(body: unknown, from: "nodes" | "site"): unknown {
    const one = (rpc: Rpc & { id: unknown }) => {
      this.reads[from] += 1;
      try {
        const honest = this.answer(rpc);
        return { jsonrpc: "2.0", id: rpc.id, result: from === "site" && this.siteLies ? this.siteLies(rpc, honest) : honest };
      } catch (error) {
        return { jsonrpc: "2.0", id: rpc.id, error: error instanceof Revert || !/^no /.test((error as Error).message) ? { code: 3, message: "execution reverted", data: "0x" } : { code: -32601, message: "unknown method" } };
      }
    };
    return Array.isArray(body) ? body.map(one) : one(body as Rpc & { id: unknown });
  }

  /** What the wallet does once its owner presses Confirm. */
  confirm(raw: Record<string, unknown>): Hex {
    const ask = { from: raw.from as Address, to: raw.to as Address, data: (raw.data ?? raw.input ?? "0x") as Hex, value: BigInt((raw.value as string) ?? 0), raw };
    this.asked.push(ask);
    try {
      const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: ask.data });
      if (functionName === "approve") this.allowances.set(`${ask.to.toLowerCase()}:${(args[0] as string).toLowerCase()}`, args[1] as bigint);
    } catch {
      /* not an approval */
    }
    return `0x${this.asked.length.toString(16).padStart(64, "0")}`;
  }

  /** Replaces fetch: the public nodes, OKPad's own server, and the version file. */
  fetch = async (input: unknown, init?: { body?: unknown }): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/site-version")) return Response.json({ contracts: this.contractsId });
    const from = url.includes("/api/rpc") ? "site" : "nodes";
    if (this.down[from]) throw new TypeError("fetch failed");
    return Response.json(this.reply(JSON.parse(String(init?.body)), from));
  };

  wallet(): WalletClient {
    const request = async ({ method, params }: Rpc): Promise<unknown> => {
      if (method === "eth_chainId") return `0x${this.chainId.toString(16)}`;
      if (method === "eth_accounts") return this.accounts;
      if (method === "eth_sendTransaction") return this.confirm(params![0] as Record<string, unknown>);
      // MetaMask and others report their own outage this way, and viem takes it for a contract saying no.
      if (this.down.wallet) throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603, data: { cause: "Failed to fetch" } });
      this.reads.wallet += 1;
      return this.answer({ method, params });
    };
    return createWalletClient({ transport: custom({ request } as never, { retryCount: 0 }) });
  }
}
