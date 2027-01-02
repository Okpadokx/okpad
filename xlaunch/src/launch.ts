import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { FACTORY, WOKB } from "./config.js";
import { hasOkAddressEnding, predictTokenOffchain, predictTokenOnchain, readerFromClient } from "./okAddress.js";
import { mineOkAddress, randomLaunchSalt } from "./okAddressMine.js";

const LAUNCH_ABI = [
  {
    type: "function",
    name: "launch",
    stateMutability: "payable",
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "metadataURI", type: "string" },
      { name: "feeRecipient", type: "address" },
      { name: "preset", type: "uint8" },
      { name: "salt", type: "bytes32" },
      { name: "minTokensOut", type: "uint256" },
    ],
    outputs: [
      { name: "token", type: "address" },
      { name: "positionId", type: "uint256" },
      { name: "tokensOut", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "launchFeeOKB",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export type LaunchResult = { token: Address; salt: Hex; hash: Hex };

export async function launchWithOkSalt(options: {
  rpcUrl: string;
  privateKey: Hex;
  name: string;
  symbol: string;
  imageUrl?: string;
  feeRecipient: Address;
}): Promise<LaunchResult> {
  const account: PrivateKeyAccount = privateKeyToAccount(options.privateKey);
  const publicClient = createPublicClient({ transport: http(options.rpcUrl) });
  const wallet = createWalletClient({ account, transport: http(options.rpcUrl) });
  const reader = readerFromClient(publicClient, FACTORY);
  const probe = await predictTokenOffchain(reader, account.address, options.name, options.symbol, randomLaunchSalt(), FACTORY);
  const mined = mineOkAddress({
    creator: account.address,
    name: options.name,
    symbol: options.symbol,
    inputs: probe.inputs,
    quote: WOKB,
    timeoutMs: 20_000,
  });
  if (!mined.found || !mined.salt || !mined.address) throw new Error("Could not mine a 0C0C address.");
  const predicted = await predictTokenOnchain(publicClient, account.address, options.name, options.symbol, mined.salt, FACTORY);
  if (!hasOkAddressEnding(predicted) || predicted.toLowerCase() !== mined.address.toLowerCase()) {
    throw new Error("Mined salt no longer matches predictToken.");
  }
  const fee = (await publicClient.readContract({
    address: FACTORY,
    abi: LAUNCH_ABI,
    functionName: "launchFeeOKB",
  })) as bigint;
  const metadata = JSON.stringify({
    name: options.name,
    symbol: options.symbol,
    image: options.imageUrl ?? "",
    description: "Launched from an X post.",
  });
  const hash = await wallet.writeContract({
    account,
    chain: null,
    address: FACTORY,
    abi: LAUNCH_ABI,
    functionName: "launch",
    args: [options.name, options.symbol, metadata, options.feeRecipient, 0, mined.salt, 0n],
    value: fee,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("Launch transaction failed.");
  return { token: predicted, salt: mined.salt, hash };
}
