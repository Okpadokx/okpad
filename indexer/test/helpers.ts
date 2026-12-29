import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { RpcLog } from "../src/rpc.js";
import { CONTRACTS } from "../src/config.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Real logs emitted by the OKPad contracts on X Layer Mainnet, captured read-only via eth_getLogs. */
/**
 * The fixture was captured from the V1.2 deployment. Its emitter addresses are remapped to the
 * current (V1.3) contract addresses so decoding and scanning tests follow indexer/src/config.ts.
 */
const V12_TO_CURRENT: Record<string, string> = {
  "0x9f86ee6bfb1a2b2f987e50b1278bed04abc6571b": CONTRACTS.DirectLaunchFactory,
  "0x14489bc7ed406bb64c21632fb2a8b0c29c581ef1": CONTRACTS.FeeRouter,
  "0x2b04be3ad0a6fef5fea96f23490d693c3d68529c": CONTRACTS.LpLocker,
  "0x67f693f774667ee555c088ed2aa28c46cb969ba5": CONTRACTS.TaxRouter,
};

export function mainnetLogs(): RpcLog[] {
  const logs = JSON.parse(readFileSync(join(here, "..", "..", "test", "fixtures", "mainnet-logs.json"), "utf8")) as RpcLog[];
  return logs.map((log) => {
    const mapped = V12_TO_CURRENT[log.address.toLowerCase()];
    return mapped ? { ...log, address: mapped } : log;
  });
}

export interface FakeChainOptions {
  head: number;
  logs: RpcLog[];
  chainId?: number;
  /** Max block span accepted by eth_getLogs (inclusive count). */
  maxRange?: number;
  /** Endpoints that always fail with HTTP 503. */
  downUrls?: string[];
  /** Override block hashes, e.g. to simulate a reorg. */
  hashOverrides?: Map<number, string>;
}

export function blockHash(n: number, fork = "a"): string {
  return "0x" + (fork === "a" ? "aa" : "bb") + n.toString(16).padStart(62, "0");
}

/** In-memory JSON-RPC endpoint that serves fixture logs and enforces a block-range limit. */
export function fakeFetch(chain: FakeChainOptions) {
  const calls: { url: string; method: string; params: unknown[] }[] = [];
  const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as { method: string; params: unknown[] };
    calls.push({ url, method: body.method, params: body.params });
    const reply = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
    if (chain.downUrls?.includes(url)) return reply({ error: "unavailable" }, 503);
    const ok = (result: unknown) => reply({ jsonrpc: "2.0", id: 1, result });
    switch (body.method) {
      case "eth_chainId":
        return ok("0x" + (chain.chainId ?? 196).toString(16));
      case "eth_blockNumber":
        return ok("0x" + chain.head.toString(16));
      case "eth_getBlockByNumber": {
        const n = Number(BigInt(body.params[0] as string));
        const hash = chain.hashOverrides?.get(n) ?? blockHash(n);
        return ok({ number: "0x" + n.toString(16), hash, timestamp: "0x0" });
      }
      case "eth_getLogs": {
        const filter = body.params[0] as { fromBlock: string; toBlock: string; address: string[] };
        const from = Number(BigInt(filter.fromBlock));
        const to = Number(BigInt(filter.toBlock));
        if (to - from + 1 > (chain.maxRange ?? 100)) {
          return reply({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "block range greater than 100 max" } });
        }
        const addresses = new Set(filter.address.map((a) => a.toLowerCase()));
        const logs = chain.logs
          .filter((l) => {
            const b = Number(BigInt(l.blockNumber));
            return b >= from && b <= to && addresses.has(l.address.toLowerCase());
          })
          .map((l) => ({ ...l, blockHash: chain.hashOverrides?.get(Number(BigInt(l.blockNumber))) ?? l.blockHash }));
        return ok(logs);
      }
      default:
        return reply({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "method not found" } });
    }
  };
  return { fetchFn, calls };
}
