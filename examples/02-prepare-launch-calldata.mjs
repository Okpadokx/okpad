// Builds unsigned launchQuoted calldata with @okpad/sdk, decodes it back to prove the
// encoding, and dry-runs it with eth_call against live X Layer Mainnet (196).
// Read-only: nothing is signed or broadcast, and no private key is used.
//
//   node 02-prepare-launch-calldata.mjs

import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, formatUnits, keccak256, parseAbi, toHex } from "viem";
import {
  LAUNCH_FEE_WEI,
  XLAYER_MAINNET_ADDRESSES,
  createOkpadPublicClient,
  directLaunchFactoryAbi,
  encodeLaunchQuotedCall,
  quoteBySymbol,
  validateLaunchParams,
} from "@okpad/sdk";

const predictAbi = parseAbi([
  "function predictToken(address creator, string name, string symbol, bytes32 salt) view returns (address)",
]);

const client = createOkpadPublicClient(process.env.XLAYER_RPC_URL || undefined);
const factory = XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;

const chainId = await client.getChainId();
if (chainId !== XLAYER_MAINNET_ADDRESSES.chainId) {
  throw new Error(`Expected X Layer Mainnet chain id 196, got ${chainId}`);
}

const liveLaunchFee = await client.readContract({
  address: factory,
  abi: directLaunchFactoryAbi,
  functionName: "launchFeeOKB",
});

// Example launch parameters. Change these for your own token.
const name = "Example Token";
const symbol = "EXMPL";
const metadataURI = "";
const preset = 0;
const extraTaxBps = 0;
const initialOkbBuyWei = 5_000_000_000_000_000n; // 0.005 OKB dev buy, paid as extra msg.value
const salt = keccak256(toHex("okpad-example-launch"));
const quote = XLAYER_MAINNET_ADDRESSES.WOKB;

const check = validateLaunchParams({ name, symbol, metadataURI, preset, quote, extraTaxBps });
console.log(`Launch params valid: ${check.ok}${check.ok ? "" : ` (${check.errors.join("; ")})`}`);
if (!check.ok) process.exit(1);

const call = encodeLaunchQuotedCall({
  name,
  symbol,
  metadataURI,
  preset,
  salt,
  quote,
  extraTaxBps,
  initialOkbBuyWei,
  launchFeeWei: liveLaunchFee,
});

const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: call.data });
if (decoded.functionName !== "launchQuoted") {
  throw new Error(`Unexpected function selector: ${decoded.functionName}`);
}
const [dName, dSymbol, , dFeeRecipient, dPreset, dSalt, , dQuote, dTax] = decoded.args;

console.log("");
console.log("Unsigned launchQuoted transaction (do not send unless you intend to launch)");
console.log(`  to:        ${call.to}`);
console.log(`  value:     ${call.value} wei (${formatUnits(call.value, 18)} OKB)`);
console.log(`  launchFee: ${formatUnits(liveLaunchFee, 18)} OKB (live launchFeeOKB; SDK default ${formatUnits(LAUNCH_FEE_WEI, 18)} OKB)`);
console.log(`  dev buy:   ${formatUnits(initialOkbBuyWei, 18)} OKB`);
console.log(`  calldata:  ${call.data}`);
console.log(`  selector:  ${call.data.slice(0, 10)}`);
console.log("");
console.log("Decoded calldata");
console.log(`  name:         ${dName}`);
console.log(`  symbol:       ${dSymbol}`);
console.log(`  feeRecipient: ${dFeeRecipient} (zero address = creator receives creator fees)`);
console.log(`  preset:       ${dPreset}`);
console.log(`  salt:         ${dSalt}`);
console.log(`  quote:        ${dQuote} (${quoteBySymbol("OKB")?.symbol ?? "unknown"})`);
console.log(`  extraTaxBps:  ${dTax}`);

if (
  dName !== name ||
  dSymbol !== symbol ||
  Number(dPreset) !== preset ||
  dSalt.toLowerCase() !== salt.toLowerCase() ||
  dQuote.toLowerCase() !== quote.toLowerCase() ||
  call.value !== liveLaunchFee + initialOkbBuyWei ||
  liveLaunchFee !== LAUNCH_FEE_WEI
) {
  throw new Error("Decoded calldata does not match the requested launch parameters");
}

// Show that the SDK rejects invalid parameters before anything is signed.
try {
  encodeLaunchQuotedCall({ name, symbol, metadataURI, preset, salt, quote, extraTaxBps: 501 });
  throw new Error("Expected extraTaxBps 501 to be rejected");
} catch (error) {
  if (!String(error.message).startsWith("Invalid launch params")) throw error;
  console.log(`\nRejected invalid tax as expected: ${error.message}`);
}

// Dry-run the launch with eth_call from a placeholder sender. eth_call does not
// change state, so this only reports what the launch would return.
const simulatedCreator = "0x000000000000000000000000000000000000dEaD";
const predicted = await client.readContract({
  address: factory,
  abi: predictAbi,
  functionName: "predictToken",
  args: [simulatedCreator, name, symbol, salt],
});

const simulation = await client.call({
  account: simulatedCreator,
  to: call.to,
  data: call.data,
  value: call.value,
});
const [token, positionId, tokensOut] = decodeFunctionResult({
  abi: directLaunchFactoryAbi,
  functionName: "launchQuoted",
  data: simulation.data,
});

console.log("");
console.log(`eth_call simulation from ${simulatedCreator} (no state change)`);
console.log(`  predicted token (predictToken): ${predicted}`);
console.log(`  simulated token:                ${token}`);
console.log(`  simulated positionId:           ${positionId}`);
console.log(`  simulated dev-buy tokens out:   ${formatUnits(tokensOut, 18)}`);

if (predicted.toLowerCase() !== token.toLowerCase()) {
  throw new Error("Simulated token address does not match predictToken");
}
const alreadyLaunched = await client.readContract({
  address: factory,
  abi: directLaunchFactoryAbi,
  functionName: "isLaunchToken",
  args: [token],
});
console.log(`  token already exists on-chain:  ${alreadyLaunched} (simulation was not broadcast)`);
if (alreadyLaunched) process.exit(1);
console.log("\nCalldata prepared and verified. Nothing was signed or broadcast.");
