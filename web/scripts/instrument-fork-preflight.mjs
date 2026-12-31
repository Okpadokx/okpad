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
