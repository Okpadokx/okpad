import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import { createPublicClient, http, parseAbi } from "viem";
import { assertLocalFork } from "./fork-safety.mjs";

const rpc = process.env.E2E_RPC_URL || "http://127.0.0.1:8546";
await assertLocalFork(rpc);

const key = "0x" + randomBytes(32).toString("hex");
const poorKey = "0x" + randomBytes(32).toString("hex");
const account = privateKeyToAccount(key);

const response = await fetch(rpc, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [account.address, "0x8ac7230489e80000"] }),
  redirect: "error",
  signal: AbortSignal.timeout(60000),
});
const result = await response.json();
if (!response.ok || result.error || !Object.hasOwn(result, "result") || (result.result !== null && result.result !== true)) {
  throw new Error("Could not fund the ephemeral account on the local fork.");
}

// Simulate the launch independently so a failing browser preflight has a clear cause.
const client = createPublicClient({ transport: http(rpc, { timeout: 120_000, retryCount: 0 }) });
const abi = parseAbi([
  "function launchQuoted(string name,string symbol,string metadataURI,address feeRecipient,uint8 preset,bytes32 salt,uint256 minTokensOut,address quote,uint16 extraTaxBps,uint256 quoteBuyAmount) payable returns (address token,uint256 positionId,uint256 tokensOut)",
]);
try {
  await client.simulateContract({
    account: account.address,
    address: "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529",
    abi,
    functionName: "launchQuoted",
    args: ["Fork Test", "FORK", "", "0x0000000000000000000000000000000000000000", 0, "0x" + randomBytes(32).toString("hex"), 1n, "0xe538905cf8410324e03A5A23C1c177a474D59b2b", 0, 0n],
    value: 60_000_000_000_000_000n,
  });
  console.log("Local fork launch simulation passed.");
} catch (error) {
  console.error("Local fork launch simulation failed:", error.shortMessage || error.message, error.cause?.shortMessage || "", error.cause?.details || "");
  throw new Error("Local fork launch simulation failed.");
}

const child = spawn(process.execPath, [fileURLToPath(new URL("./e2e-fork.mjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...process.env, E2E_RPC_URL: rpc, E2E_PRIVATE_KEY: key, E2E_POOR_PRIVATE_KEY: poorKey },
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
