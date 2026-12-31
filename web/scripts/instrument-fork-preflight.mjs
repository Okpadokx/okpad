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
