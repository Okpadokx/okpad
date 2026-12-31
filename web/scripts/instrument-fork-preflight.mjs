import { readFileSync, writeFileSync } from "node:fs";

// This is run only in the disposable CI checkout before starting the web server.
const path = new URL("../lib/preflight.ts", import.meta.url);
const source = readFileSync(path, "utf8");
const anchor = "    throw new Error(explainRevert(err));";
if (source.split(anchor).length !== 2) throw new Error("Preflight diagnostic anchor changed.");
const diagnostic = `    const detail = err as { shortMessage?: string; details?: string; cause?: { shortMessage?: string; details?: string } };
    console.warn("E2E_PREFLIGHT " + JSON.stringify({
      shortMessage: detail.shortMessage,
      details: detail.details,
      cause: detail.cause?.shortMessage,
      causeDetails: detail.cause?.details,
    }).slice(0, 800));
`;
writeFileSync(path, source.replace(anchor, diagnostic + anchor));

 // A fork must never fall back to a public node with different state.
 const forkRpc = new URL(process.env.E2E_RPC_URL || "");
 if (forkRpc.protocol !== "http:" || forkRpc.hostname !== "127.0.0.1" || forkRpc.port !== "8546" ||
     process.env.NEXT_PUBLIC_XLAYER_RPC_URL !== forkRpc.href.replace(/\/$/, "")) {
   throw new Error("Expected the configured loopback fork RPC.");
 }
 const chainsPath = new URL("../lib/chains.ts", import.meta.url);
 const chains = readFileSync(chainsPath, "utf8");
 const fallback = "const urls = [...preferred, chain.rpcUrl, chain.fallbackRpcUrl]";
 if (chains.split(fallback).length !== 2) throw new Error("RPC isolation anchor changed.");
 writeFileSync(chainsPath, chains.replace(fallback, "const urls = [...preferred]"));

 // Fork nodes may retrieve uncached state over a slow upstream connection.
 // Extend deadlines only in this disposable test checkout.
 for (const [relative, before, after] of [
   ["../lib/rpc.ts", "const RPC_TIMEOUT_MS = 4_500;", "const RPC_TIMEOUT_MS = 60_000;"],
   ["../app/api/rpc/route.ts", "const RPC_TIMEOUT_MS = 4_500;", "const RPC_TIMEOUT_MS = 60_000;"],
   ["../lib/snapshotCache.ts", "const FIRST_READ_MS = 9_000;", "const FIRST_READ_MS = 90_000;"],
   ["../lib/snapshotCache.ts", "const REFRESH_READ_MS = 3_000;", "const REFRESH_READ_MS = 60_000;"],
   ["../lib/snapshotClient.ts", "AbortSignal.timeout(4_500)", "AbortSignal.timeout(90_000)"],
   ["../lib/formErrors.ts", "export const READ_TIMEOUT_MS = 20_000;", "export const READ_TIMEOUT_MS = 90_000;"],
 ]) {
   const file = new URL(relative, import.meta.url);
   const contents = readFileSync(file, "utf8");
   if (contents.split(before).length !== 2) throw new Error("Fork deadline anchor changed: " + relative);
   writeFileSync(file, contents.replace(before, after));
 }
