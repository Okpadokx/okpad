/**
 * Sync engine: resumes from the stored cursor, scans new blocks, checkpoints
 * after every fetched range, and rolls back on shallow reorgs.
 */
import { type IndexerConfig } from "./config.js";
import { indexedAddresses } from "./suites.js";
import { decodeLog, type IndexedEvent } from "./decode.js";
import type { RpcClient } from "./rpc.js";
import { scanLogs } from "./scanner.js";
import { applyEvents, createEmptyState, rollbackAbove, type IndexerState } from "./state.js";
import { loadState, saveState } from "./store.js";

export interface SyncOptions {
  config: IndexerConfig;
  client: RpcClient;
  /** Stop after catching up once (always true for sync:once). */
  toBlock?: bigint;
  /** Ignore any stored checkpoint and rescan from the start block. */
  reset?: boolean;
  /** Persist checkpoints to disk. */
  persist?: boolean;
  /** How many blocks to rewind when the stored cursor hash no longer matches the chain. */
  reorgDepth?: bigint;
  log?: (message: string) => void;
}

export interface SyncSummary {
  chainId: number;
  fromBlock: number;
  toBlock: number;
  headBlock: number;
  resumed: boolean;
  reorgRollbackBlocks: number;
  newEvents: number;
  requests: number;
  rangeReductions: number;
  statePath: string;
  tokens: { symbol: string; address: string; quote: string; extraTaxBps: number; lpLocked: boolean; launchedAtBlock: number }[];
  stats: IndexerState["stats"];
  cursor: IndexerState["cursor"];
}

const ADDRESSES = indexedAddresses();

export async function syncOnce(options: SyncOptions): Promise<{ state: IndexerState; summary: SyncSummary }> {
  const { config, client } = options;
  const log = options.log ?? (() => {});
  const persist = options.persist ?? true;
  const reorgDepth = options.reorgDepth ?? 20n;

  const chainId = await client.chainId();
  if (chainId !== config.chainId) {
    throw new Error("RPC reports chain id " + chainId + ", expected " + config.chainId);
  }

  let state = options.reset ? null : await loadState(config.statePath);
  if (state && (state.chainId !== config.chainId || state.startBlock !== Number(config.startBlock))) {
    log("stored checkpoint is for a different chain or start block; rescanning");
    state = null;
  }
  const resumed = state !== null && state.cursor.lastBlock !== null;
  if (!state) state = createEmptyState(config.chainId, config.startBlock);

  let reorgRollbackBlocks = 0;
  if (state.cursor.lastBlock !== null && state.cursor.lastBlockHash) {
    const cursorBlock = BigInt(state.cursor.lastBlock);
    const onChain = await client.getBlock(cursorBlock);
    if (!onChain || onChain.hash.toLowerCase() !== state.cursor.lastBlockHash.toLowerCase()) {
      const rewindTo = cursorBlock - reorgDepth < config.startBlock ? config.startBlock - 1n : cursorBlock - reorgDepth;
      const removed = rollbackAbove(state, Number(rewindTo));
      reorgRollbackBlocks = Number(cursorBlock - rewindTo);
      state.cursor.lastBlock = rewindTo >= config.startBlock ? Number(rewindTo) : null;
      const rewindBlock = rewindTo >= config.startBlock ? await client.getBlock(rewindTo) : null;
      state.cursor.lastBlockHash = rewindBlock ? rewindBlock.hash.toLowerCase() : null;
      log("reorg detected at cursor " + cursorBlock + "; rolled back " + removed + " events");
    }
  }

  const head = await client.blockNumber();
  const safeHead = head - config.confirmations;
  const target = options.toBlock !== undefined && options.toBlock < safeHead ? options.toBlock : safeHead;
  const fromBlock = state.cursor.lastBlock !== null ? BigInt(state.cursor.lastBlock) + 1n : config.startBlock;

  let newEvents = 0;
  let requests = 0;
  let rangeReductions = 0;

  if (fromBlock <= target) {
    const scan = await scanLogs(client, {
      fromBlock,
      toBlock: target,
      addresses: ADDRESSES,
      chunkSize: config.chunkSize,
      log,
      onRange: async (range) => {
        const decoded: IndexedEvent[] = [];
        let unknown = 0;
        for (const raw of range.logs) {
          const outcome = decodeLog(raw);
          if (outcome.event) decoded.push(outcome.event);
          else if (outcome.unknownTopic) unknown++;
        }
        newEvents += applyEvents(state!, decoded, unknown);
        const endBlock = await client.getBlock(range.toBlock);
        state!.cursor = {
          lastBlock: Number(range.toBlock),
          lastBlockHash: endBlock ? endBlock.hash.toLowerCase() : null,
          updatedAt: new Date().toISOString(),
        };
        if (persist) await saveState(config.statePath, state!);
      },
    });
    requests = scan.requests;
    rangeReductions = scan.rangeReductions;
  } else if (persist) {
    await saveState(config.statePath, state);
  }

  const summary: SyncSummary = {
    chainId,
    fromBlock: Number(fromBlock),
    toBlock: Number(target),
    headBlock: Number(head),
    resumed,
    reorgRollbackBlocks,
    newEvents,
    requests,
    rangeReductions,
    statePath: config.statePath,
    tokens: state.tokens.map((t) => ({
      symbol: t.symbol,
      address: t.address,
      quote: t.quote,
      extraTaxBps: t.extraTaxBps,
      lpLocked: t.lpLocked,
      launchedAtBlock: t.launchedAtBlock,
    })),
    stats: state.stats,
    cursor: state.cursor,
  };
  return { state, summary };
}
