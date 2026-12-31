/** In-memory X Layer JSON-RPC used through globalThis.fetch, so the real lib code runs unchanged. */
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type Address,
  type Hex,
} from "viem";
import { erc20Abi, feeRouterAbi, launchpadAbi, multicall3Abi, poolAbi } from "../../abi.ts";

export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;

export type FakeToken = { address: Address; pool: Address; creator: Address; symbol: string; createdAt: bigint; quote?: Address; quoteDecimals?: number; sqrtPriceX96?: bigint; tokenIsToken0?: boolean; /** Lowercase wallet to balance. Without it every wallet holds the whole supply. */ balances?: Record<string, bigint> };
export type FakeSuite = {
  factory: Address;
  feeRouter: Address;
  tokens: FakeToken[];
  creatorFees: bigint;
  quoteFees: Record<string, bigint>;
};

type Handler = (functionName: string, args: readonly unknown[]) => unknown;
const REVERT = Symbol("revert");
const IS_LAUNCH_TOKEN = { type: "function", name: "isLaunchToken", stateMutability: "view", inputs: [{ name: "token", type: "address" }], outputs: [{ type: "bool" }] } as const;

function hasSelector(abi: Abi, data: Hex): boolean {
  return abi.some((item) => item.type === "function" && toFunctionSelector(item as AbiFunction) === data.slice(0, 10));
}

export class FakeChain {
  suites: FakeSuite[];
  blockNumber = 90_000_000n;
  /** Lowercase addresses whose calls fail at the RPC (HTTP 500), including inside a multicall. */
  down = new Set<string>();
  /** Lowercase addresses whose calls never answer. */
  hang = new Set<string>();
  /** Every eth_call target, unpacked from multicalls. */
  targets: string[] = [];
  /** Lowercase addresses that have code besides the factories and fee routers. */
  contracts = new Set<string>(["0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca"]);
  requests: { method: string; params: unknown[] }[] = [];
  logs: { address: Address; topics: Hex[]; data: Hex }[] = [];

  constructor(suites: FakeSuite[]) {
    this.suites = suites;
  }

  reset() {
    this.targets = [];
    this.requests = [];
  }

  addFeeRouted(feeRouter: Address, token: Address, recipient: Address, creatorShare: bigint) {
    const event = {
      type: "event",
      name: "FeeRouted",
      inputs: [
        { name: "token", type: "address", indexed: true },
        { name: "feeRecipient", type: "address", indexed: true },
        { name: "totalFee", type: "uint256", indexed: false },
        { name: "creatorShare", type: "uint256", indexed: false },
        { name: "treasuryShare", type: "uint256", indexed: false },
        { name: "buybackShare", type: "uint256", indexed: false },
      ],
    } as const;
    this.logs.push({
      address: feeRouter,
      topics: encodeEventTopics({ abi: [event], eventName: "FeeRouted", args: { token, feeRecipient: recipient } }) as Hex[],
      data: encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
        [creatorShare, creatorShare, 0n, 0n],
      ),
    });
  }

  private handlerFor(target: string): { abi: Abi; handle: Handler } | null {
    for (const suite of this.suites) {
      if (suite.factory.toLowerCase() === target) {
        return {
          abi: [...launchpadAbi, IS_LAUNCH_TOKEN] as Abi,
          handle: (name, args) => {
            if (name === "isLaunchToken") return suite.tokens.some((row) => row.address.toLowerCase() === String(args[0]).toLowerCase());
            if (name === "tokenCount") return BigInt(suite.tokens.length);
            if (name === "launchFeeOKB") return 10n ** 16n;
            if (name === "tokenAt") return suite.tokens[Number(args[0])].address;
            if (name === "getTokenInfo") {
              const token = suite.tokens.find((row) => row.address.toLowerCase() === String(args[0]).toLowerCase());
              if (!token) return REVERT;
              return {
                token: token.address,
                creator: token.creator,
                feeRecipient: token.creator,
                name: token.symbol,
                symbol: token.symbol,
                metadataURI: "",
                createdAt: token.createdAt,
                pool: token.pool,
                positionId: 1n,
                startingMcOkb: 32n * 10n ** 18n,
                tokenIsToken0: token.tokenIsToken0 ?? true,
                quote: token.quote ?? WOKB,
                startingMc: 32n * 10n ** 18n,
                extraTaxBps: 200,
                quoteDecimals: token.quoteDecimals ?? 18,
              };
            }
            return REVERT;
          },
        };
      }
      if (suite.feeRouter.toLowerCase() === target) {
        return {
          abi: feeRouterAbi as Abi,
          handle: (name, args) => {
            if (name === "creatorFees") return suite.creatorFees;
            if (name === "creatorFeesQuote") return suite.quoteFees[String(args[1]).toLowerCase()] ?? 0n;
            if (name === "mainToken" || name === "platformTreasury") return "0x0000000000000000000000000000000000000000";
            if (name === "mainTokenLocked") return false;
            return 0n;
          },
        };
      }
      for (const token of suite.tokens) {
        if (token.address.toLowerCase() === target) {
          return { abi: erc20Abi as Abi, handle: (name, args) => (name === "decimals" ? 18 : name === "balanceOf" && token.balances ? token.balances[String(args[0]).toLowerCase()] ?? 0n : 10n ** 27n) };
        }
        if (token.pool.toLowerCase() === target) {
          return {
            abi: [...poolAbi, { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] }] as Abi,
            handle: (name) => (name === "slot0" ? [token.sqrtPriceX96 ?? 2n ** 96n, 0, 0, 1, 1, 0, true] : name === "liquidity" ? 5n : REVERT),
          };
        }
      }
    }
    if (target === WOKB.toLowerCase()) return { abi: erc20Abi as Abi, handle: () => 7n };
    return null;
  }

  private call(target: string, data: Hex): Hex | null {
    this.targets.push(target);
    const found = this.handlerFor(target);
    if (!found || !hasSelector(found.abi, data)) return null;
    const { functionName, args } = decodeFunctionData({ abi: found.abi, data });
    const result = found.handle(functionName, args ?? []);
    if (result === REVERT) return null;
    return encodeFunctionResult({ abi: found.abi, functionName, result } as never);
  }

  private touches(params: unknown): string[] {
    const { to, data } = (params as { to: string; data: Hex }[])[0];
    if (to.toLowerCase() !== MULTICALL3) return [to.toLowerCase()];
    const { args } = decodeFunctionData({ abi: multicall3Abi, data });
    return (args![0] as readonly { target: string }[]).map((row) => row.target.toLowerCase());
  }

  fetch = async (input: unknown, init?: { body?: string }): Promise<Response> => {
    const url = String((input as { url?: string }).url ?? input);
    if (!/xlayer/.test(url) || !init?.body) return new Response("{}", { status: 500 });
    const { id, method, params } = JSON.parse(init.body) as { id: number; method: string; params: unknown[] };
    this.requests.push({ method, params });
    const ok = (result: unknown) =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "Content-Type": "application/json" } });
    const revert = () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted", data: "0x" } }), {
        headers: { "Content-Type": "application/json" },
      });
    if (method === "eth_chainId") return ok("0xc4");
    if (method === "eth_gasPrice") return ok("0x1");
    if (method === "eth_blockNumber") return ok(`0x${this.blockNumber.toString(16)}`);
    // Our contracts have code. Wallets, tokens and everything else here do not.
    if (method === "eth_getCode") {
      const at = String(params[0]).toLowerCase();
      return ok(this.contracts.has(at) || this.suites.some((suite) => suite.factory.toLowerCase() === at || suite.feeRouter.toLowerCase() === at) ? "0x6001" : "0x");
    }
    if (method === "eth_getLogs") {
      const { address, topics, toBlock } = params[0] as { address: string | string[]; topics: (Hex | null)[]; toBlock: Hex };
      const wanted = [address].flat().map((a) => a.toLowerCase());
      // Everything sits in the latest block, so only the chunk that reaches it returns logs.
      const rows = BigInt(toBlock) < this.blockNumber ? [] : this.logs;
      return ok(
        rows
          .filter((log) => wanted.includes(log.address.toLowerCase()))
          .filter((log) => (topics ?? []).every((topic, i) => !topic || log.topics[i]?.toLowerCase() === topic.toLowerCase()))
          .map((log, i) => ({
            ...log,
            blockNumber: toBlock,
            blockHash: `0x${"1".repeat(64)}`,
            transactionHash: `0x${"2".repeat(64)}`,
            transactionIndex: "0x0",
            logIndex: `0x${i.toString(16)}`,
            removed: false,
          })),
      );
    }
    if (method !== "eth_call") return new Response("{}", { status: 500 });
    const touched = this.touches(params);
    if (touched.some((target) => this.hang.has(target))) return new Promise<Response>(() => undefined);
    if (touched.some((target) => this.down.has(target))) return new Response("{}", { status: 500 });
    const { to, data } = (params as { to: string; data: Hex }[])[0];
    if (to.toLowerCase() !== MULTICALL3) {
      const result = this.call(to.toLowerCase(), data);
      return result === null ? revert() : ok(result);
    }
    const { args } = decodeFunctionData({ abi: multicall3Abi, data });
    const rows = (args![0] as readonly { target: string; callData: Hex }[]).map((row) => {
      const result = this.call(row.target.toLowerCase(), row.callData);
      return { success: result !== null, returnData: result ?? ("0x" as Hex) };
    });
    return ok(encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: rows } as never));
  };
}
