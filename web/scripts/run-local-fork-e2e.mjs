import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mnemonicToAccount } from "viem/accounts";
import { bytesToHex, createPublicClient, http, parseAbi } from "viem";
import { assertLocalFork } from "./fork-safety.mjs";
import { LAUNCHPAD_ADDRESS } from "../lib/config.ts";
import { QUOTE_ASSETS } from "../lib/quotes.ts";

const rpc = process.env.E2E_RPC_URL || "http://127.0.0.1:8546";
await assertLocalFork(rpc);

// The workflow starts Anvil with this fresh mnemonic and pre-funded accounts.
const mnemonic = process.env.E2E_MNEMONIC;
if (!mnemonic) throw new Error("E2E_MNEMONIC is required for the local fork.");
const account = mnemonicToAccount(mnemonic);
const poor = mnemonicToAccount(mnemonic, { addressIndex: 1 });
const keyBytes = account.getHdKey().privateKey;
const poorKeyBytes = poor.getHdKey().privateKey;
if (!keyBytes || !poorKeyBytes) throw new Error("Could not derive local fork accounts.");
const key = bytesToHex(keyBytes);
const poorKey = bytesToHex(poorKeyBytes);

// Simulate the launch independently so a failing browser preflight has a clear cause.
const client = createPublicClient({ transport: http(rpc, { timeout: 120_000, retryCount: 0 }) });
const abi = parseAbi([
  "function launchQuoted(string name,string symbol,string metadataURI,address feeRecipient,uint8 preset,bytes32 salt,uint256 minTokensOut,address quote,uint16 extraTaxBps,uint256 quoteBuyAmount) payable returns (address token,uint256 positionId,uint256 tokensOut)",
]);
try {
  await client.simulateContract({
    account: account.address,
    address: LAUNCHPAD_ADDRESS,
    abi,
    functionName: "launchQuoted",
    args: ["Fork Test", "FORK", "", "0x0000000000000000000000000000000000000000", 0, "0x" + randomBytes(32).toString("hex"), 1n, QUOTE_ASSETS.find((asset) => asset.id === "OKB").address, 0, 0n],
    value: 60_000_000_000_000_000n,
  });
  console.log("Local fork launch simulation passed.");
} catch (error) {
  console.error("Local fork launch simulation failed:", error.shortMessage || error.message, error.cause?.shortMessage || "", error.cause?.details || "");
  throw new Error("Local fork launch simulation failed.");
}

const { E2E_MNEMONIC: _mnemonic, ...childEnv } = process.env;
const child = spawn(process.execPath, [fileURLToPath(new URL("./e2e-fork.mjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...childEnv, E2E_RPC_URL: rpc, E2E_PRIVATE_KEY: key, E2E_POOR_PRIVATE_KEY: poorKey },
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
