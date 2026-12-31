import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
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

const child = spawn(process.execPath, [fileURLToPath(new URL("./e2e-fork.mjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...process.env, E2E_RPC_URL: rpc, E2E_PRIVATE_KEY: key, E2E_POOR_PRIVATE_KEY: poorKey },
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
