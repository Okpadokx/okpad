// Lists every token launched by the OKPad DirectLaunchFactory and every quote asset
// configured in @okpad/sdk, cross-checked against live X Layer Mainnet (196) state.
// Read-only: no private key, no transactions.
//
//   cd sdk && npm ci && npm run build
//   cd ../examples && npm install
//   node 01-list-tokens-and-quotes.mjs

import { formatUnits, parseAbi } from "viem";
import {
  QUOTE_ASSETS,
  XLAYER_MAINNET_ADDRESSES,
  createOkpadPublicClient,
  directLaunchFactoryAbi,
  getProtocolSnapshot,
  quoteByAddress,
} from "@okpad/sdk";

// Public getters that exist on DirectLaunchFactory but are not part of the SDK ABI.
const factoryExtraAbi = parseAbi([
  "function allowedQuotes(uint256 index) view returns (address)",
  "function quoteConfig(address quote) view returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
]);

const rpcUrl = process.env.XLAYER_RPC_URL || undefined;
const client = createOkpadPublicClient(rpcUrl);
const factory = XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;

const chainId = await client.getChainId();
if (chainId !== XLAYER_MAINNET_ADDRESSES.chainId) {
  throw new Error(`Expected X Layer Mainnet chain id 196, got ${chainId}`);
}
const blockNumber = await client.getBlockNumber();
const snapshot = await getProtocolSnapshot(client);

console.log(`OKPad on X Layer Mainnet (chain ${chainId}), block ${blockNumber}`);
console.log(`DirectLaunchFactory: ${factory}`);
console.log(`Tokens launched: ${snapshot.tokenCount}`);
console.log(`Launch fee: ${formatUnits(snapshot.launchFeeOKB, 18)} OKB`);
console.log("");

console.log("Launched tokens");
console.log("idx | token | symbol | quote | pool | extraTaxBps | creator");
for (let i = 0n; i < snapshot.tokenCount; i++) {
  const token = await client.readContract({
    address: factory,
    abi: directLaunchFactoryAbi,
    functionName: "tokenAt",
    args: [i],
  });
  const info = await client.readContract({
    address: factory,
    abi: directLaunchFactoryAbi,
    functionName: "getTokenInfo",
    args: [token],
  });
  const quote = quoteByAddress(info.quote);
  const quoteLabel = quote ? quote.symbol : info.quote;
  console.log(
    `${i} | ${info.token} | ${info.symbol} | ${quoteLabel} | ${info.pool} | ${info.extraTaxBps} | ${info.creator}`,
  );
}

console.log("");
console.log(`Quote assets in @okpad/sdk: ${QUOTE_ASSETS.length}`);
console.log(`Allowed quotes on-chain (allowedQuoteCount): ${snapshot.allowedQuoteCount}`);

const onchainQuotes = [];
for (let i = 0n; i < snapshot.allowedQuoteCount; i++) {
  onchainQuotes.push(
    (
      await client.readContract({
        address: factory,
        abi: factoryExtraAbi,
        functionName: "allowedQuotes",
        args: [i],
      })
    ).toLowerCase(),
  );
}

console.log("");
console.log("Quote assets (starting market-cap presets, in quote units)");
console.log("symbol | kind | address | decimals | preset0 | preset1 | preset2 | allowed on-chain");
let mismatches = 0;
for (const asset of QUOTE_ASSETS) {
  const [allowed, decimals, preset0, preset1, preset2] = await client.readContract({
    address: factory,
    abi: factoryExtraAbi,
    functionName: "quoteConfig",
    args: [asset.address],
  });
  const listed = onchainQuotes.includes(asset.address.toLowerCase());
  const presetsMatch =
    preset0 === asset.presets[0].amount &&
    preset1 === asset.presets[1].amount &&
    preset2 === asset.presets[2].amount;
  const decimalsMatch = decimals === asset.decimals;
  if (!allowed || !listed || !presetsMatch || !decimalsMatch) mismatches++;
  console.log(
    [
      asset.symbol,
      asset.kind,
      asset.address,
      asset.decimals,
      formatUnits(preset0, decimals),
      formatUnits(preset1, decimals),
      formatUnits(preset2, decimals),
      allowed && listed ? (presetsMatch && decimalsMatch ? "yes" : "yes (preset mismatch)") : "NO",
    ].join(" | "),
  );
}

const sdkSet = new Set(QUOTE_ASSETS.map((asset) => asset.address.toLowerCase()));
const missingFromSdk = onchainQuotes.filter((address) => !sdkSet.has(address));

console.log("");
if (mismatches > 0 || missingFromSdk.length > 0 || BigInt(QUOTE_ASSETS.length) !== snapshot.allowedQuoteCount) {
  console.error(
    `Quote registry mismatch: ${mismatches} SDK quote(s) differ from chain, ${missingFromSdk.length} on-chain quote(s) missing from SDK`,
  );
  process.exit(1);
}
console.log(`All ${QUOTE_ASSETS.length} SDK quote assets are allowed on-chain with matching decimals and presets.`);
