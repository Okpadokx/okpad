import { getProtocolSnapshot, XLAYER_MAINNET_ADDRESSES } from "../dist/index.js";

const snapshot = await getProtocolSnapshot();
console.log("factory", XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory);
console.log("deployBlock", XLAYER_MAINNET_ADDRESSES.deployBlock.toString());
console.log("tokenCount", snapshot.tokenCount.toString());
console.log("allowedQuoteCount", snapshot.allowedQuoteCount.toString());
console.log("launchFeeOKB", snapshot.launchFeeOKB.toString());
console.log("totalFeesCollected", snapshot.totalFeesCollected.toString());
console.log("pendingBuybackOKB", snapshot.pendingBuybackOKB.toString());
console.log("mainToken", snapshot.mainToken);
console.log("mainTokenLocked", snapshot.mainTokenLocked);
