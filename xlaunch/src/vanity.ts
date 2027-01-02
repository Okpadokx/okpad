import {
  concatHex,
  encodeAbiParameters,
  getAddress,
  keccak256,
  slice,
  type Address,
  type Hex,
} from "viem";
import { LAUNCHPAD_TOKEN_CREATION_CODE } from "./config.js";

export const XBTC_QUOTE_ADDRESS = "0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f" as Address;

export function isXbtcQuote(quote: string | null | undefined): boolean {
  return typeof quote === "string" && quote.toLowerCase() === XBTC_QUOTE_ADDRESS.toLowerCase();
}

export function isTokenBelowQuote(predictedToken: Address, quote: Address = XBTC_QUOTE_ADDRESS): boolean {
  return BigInt(predictedToken.toLowerCase()) < BigInt(quote.toLowerCase());
}

export function computeCreate2Address(deployer: Address, salt: Hex, initCodeHash: Hex): Address {
  const digest = keccak256(concatHex(["0xff", getAddress(deployer), salt, initCodeHash]));
  return getAddress(slice(digest, 12));
}

export function computeDirectLaunchDeploySalt(creator: Address, userSalt: Hex, launchNonce: bigint): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
      [getAddress(creator), userSalt, launchNonce],
    ),
  );
}

export function computeLaunchTokenInitCodeHash(
  name: string,
  symbol: string,
  factory: Address,
  creationCode: Hex = LAUNCHPAD_TOKEN_CREATION_CODE,
): Hex {
  return keccak256(
    concatHex([
      creationCode,
      encodeAbiParameters(
        [{ type: "string" }, { type: "string" }, { type: "address" }],
        [name, symbol, getAddress(factory)],
      ),
    ]),
  );
}
