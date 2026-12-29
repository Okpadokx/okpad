import {
  concatHex,
  encodeAbiParameters,
  getAddress,
  isAddress,
  keccak256,
  slice,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { XLAYER_MAINNET_ADDRESSES } from "./addresses.js";

/** Maximum combined hex characters allowed for browser-safe vanity mining. */
export const MAX_VANITY_HEX_LENGTH = 6;

/** Default iteration cap when mining a vanity salt. */
export const DEFAULT_MAX_VANITY_ITERATIONS = 250_000;

/** Hard upper bound on iterations per mineVanitySalt call. */
export const MAX_VANITY_ITERATIONS = 5_000_000;

/** Dedicated CREATE2 deployer address for LaunchpadToken (single config source: XLAYER_MAINNET_ADDRESSES.LaunchpadTokenDeployer). */
export const LAUNCHPAD_TOKEN_DEPLOYER: Address = XLAYER_MAINNET_ADDRESSES.LaunchpadTokenDeployer;

/** Compiled creation bytecode of LaunchpadToken (built with dividendPool hook, deployed via LaunchpadTokenDeployer). */
export const LAUNCHPAD_TOKEN_CREATION_CODE: Hex = "0x60a0806040523461025b57610e65803803809161001c8285610476565b833981019060608183031261025b5780516001600160401b03811161025b5782610047918301610499565b60208201519092906001600160401b03811161025b5760409161006b918401610499565b9101516001600160a01b0381169081810361025b5783516001600160401b03811161037c57600354600181811c9116801561046c575b602082101461035e57601f81116103fe575b50602094601f821160011461039b579481929394955f92610390575b50508160011b915f199060031b1c1916176003555b82516001600160401b03811161037c57600454600181811c91168015610372575b602082101461035e57601f81116102f0575b506020601f821160011461028d57819293945f92610282575b50508160011b915f199060031b1c1916176004555b8115610273576080526002546b033b2e3c9fd0803ce8000000810180911161025f57600255805f525f60205260405f206b033b2e3c9fd0803ce80000008154019055805f7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60206040516b033b2e3c9fd0803ce80000008152a36005546001600160a01b031690816101f1575b60405161097690816104ef823960805181818161012a01526101a50152f35b813b1561025b575f9160648392604051948593849263677ba3d360e01b845282600485015260248401526b033b2e3c9fd0803ce800000060448401525af1801561025057610240575b806101d2565b5f61024a91610476565b5f61023a565b6040513d5f823e3d90fd5b5f80fd5b634e487b7160e01b5f52601160045260245ffd5b63d92e233d60e01b5f5260045ffd5b015190505f80610130565b601f1982169060045f52805f20915f5b8181106102d8575095836001959697106102c0575b505050811b01600455610145565b01515f1960f88460031b161c191690555f80806102b2565b9192602060018192868b01518155019401920161029d565b818111156101175760045f52601f820160051c7f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b60208410610356575b81601f9101920160051c03905f5b828110610349575050610117565b5f8282015560010161033b565b5f915061032d565b634e487b7160e01b5f52602260045260245ffd5b90607f1690610105565b634e487b7160e01b5f52604160045260245ffd5b015190505f806100cf565b601f1982169560035f52805f20915f5b8881106103e6575083600195969798106103ce575b505050811b016003556100e4565b01515f1960f88460031b161c191690555f80806103c0565b919260206001819286850151815501940192016103ab565b818111156100b35760035f52601f820160051c7fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b60208410610464575b81601f9101920160051c03905f5b8281106104575750506100b3565b5f82820155600101610449565b5f915061043b565b90607f16906100a1565b601f909101601f19168101906001600160401b0382119082101761037c57604052565b81601f8201121561025b578051906001600160401b03821161037c57604051926104cd601f8401601f191660200185610476565b8284526020838301011161025b57815f9260208093018386015e830101529056fe6080806040526004361015610012575f80fd5b5f3560e01c90816306fdde031461054757508063095ea7b31461049f57806318160ddd1461048257806323b872dd1461044a57806330d172d514610422578063313ce5671461040757806332cb6b0c146103e157806342966c68146103c457806370a082311461038d57806379cc67901461035b57806395d89b4114610257578063a7bd3e9d1461018a578063a9059cbb14610159578063c45a0155146101155763dd62ed3e146100c1575f80fd5b34610111576040366003190112610111576100da610629565b6100e261063f565b6001600160a01b039182165f908152600160209081526040808320949093168252928352819020549051908152f35b5f80fd5b34610111575f366003190112610111576040517f00000000000000000000000000000000000000000000000000000000000000006001600160a01b03168152602090f35b346101115760403660031901126101115761017f610175610629565b602435903361072e565b602060405160018152f35b34610111576020366003190112610111576101a3610629565b7f00000000000000000000000000000000000000000000000000000000000000006001600160a01b0316330361024857600554906001600160a01b038216610239576001600160a01b031690811561022a576001600160a01b03191681176005557fdd832f055f005754aacb2ac44767f121c4385d726c00a3dc684c6183186722845f80a[REDACTED]b63d92e233d60e01b5f5260045ffd5b632efb665b60e11b5f5260045ffd5b630636a15760e11b5f5260045ffd5b34610111575f366003190112610111576040515f6004548060011c90600181168015610351575b60208310811461033d5782855290811561031957506001146102bb575b6102b7836102ab81850382610655565b604051918291826105ff565b0390f35b91905060045f527f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b915f905b8082106102ff575090915081016020016102ab61029b565b9192600181602092548385880101520191019092916102e7565b60ff191660208086019190915291151560051b840190910191506102ab905061029b565b634e487b7160e01b5f52602260045260245ffd5b91607f169161027e565b346101115760403660031901126101115761038b610377610629565b6024359061038682338361068b565b610862565b005b34610111576020366003190112610111576001600160a01b036103ae610629565b165f525f602052602060405f2054604051908152f35b346101115760203660031901126101115761038b60043533610862565b34610111575f3660031901126101115760206040516b033b2e3c9fd0803ce80000008152f35b34610111575f36600319011261011157602060405160128152f35b34610111575f366003190112610111576005546040516001600160a01b039091168152602090f35b346101115760603660031901126101115761017f610466610629565b61046e61063f565b6044359161047d83338361068b565b61072e565b34610111575f366003190112610111576020600254604051908152f35b34610111576040366003190112610111576104b8610629565b602435903315610534576001600160a01b031690811561052157335f52600160205260405f20825f526020528060405f20556040519081527f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b92560203392a3602060405160018152f35b634a1406b160e11b5f525f60045260245ffd5b63e602df0560e01b5f525f60045260245ffd5b34610111575f366003190112610111575f6003548060011c906001811680156105f5575b60208310811461033d578285529081156103195750600114610597576102b7836102ab81850382610655565b91905060035f527fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b915f905b8082106105db575090915081016020016102ab61029b565b9192600181602092548385880101520191019092916105c3565b91607f169161056b565b602060409281835280519182918282860152018484015e5f828201840152601f01601f1916010190565b600435906001600160a01b038216820361011157565b602435906001600160a01b038216820361011157565b90601f8019910116810190811067ffffffffffffffff82111761067757604052565b634e487b7160e01b5f52604160045260245ffd5b6001600160a01b039081165f818152600160209081526040808320948616835293905291909120549291905f1984106106c5575b50505050565b82841061070b578015610534576001600160a01b03821615610521575f52600160205260405f209060018060a01b03165f5260205260405f20910390555f8080806106bf565b508290637dc7a0d960e11b5f5260018060a01b031660045260245260445260645ffd5b6001600160a01b031690811561084f576001600160a01b0316801561083c57815f525f60205260405f2054838110610821578390835f525f6020520360405f2055805f525f60205260405f2083815401905580827fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef6020604051878152a36005546001600160a01b0316806107c35750505050565b803b15610111575f9283606492604051968795869463677ba3d360e01b86526004860152602485015260448401525af1801561081657610806575b8080806106bf565b5f61081091610655565b5f6107fe565b6040513d5f823e3d90fd5b91905063391434e360e21b5f5260045260245260445260645ffd5b63ec442f0560e01b5f525f60045260245ffd5b634b637e8f60e11b5f525f60045260245ffd5b6001600160a01b0316801561084f57805f525f60205260405f2054828110610927578290825f525f6020520360405f205581600254036002555f817fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef6020604051868152a36005546001600160a01b031691826108de57505050565b823b156101115760645f9283604051958694859363677ba3d360e01b8552600485015282602485015260448401525af180156108165761091b5750565b5f61092591610655565b565b9063391434e360e21b5f5260045260245260445260645ffdfea26469706673582212202239a8badbb8300389753982270d51681ad37184b8684ec7bb8c29a230fa3e5864736f6c63430008210033";

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_CHARS_RE = /^[0-9a-fA-F]*$/;

export interface MineVanitySaltOptions {
  deployer: Address;
  initCodeHash: Hex;
  prefix?: string;
  suffix?: string;
  caseSensitive?: boolean;
  maxIterations?: number;
  startNonce?: bigint;
  /** Optional salt transformation (e.g. DirectLaunchFactory deploySalt derivation). */
  transformSalt?: (candidateSalt: Hex) => Hex;
}

export interface MineVanitySaltResult {
  found: boolean;
  salt: Hex | null;
  address: Address | null;
  iterations: number;
  elapsedMs: number;
}

function assertBytes32(value: string, label: string): Hex {
  if (!BYTES32_RE.test(value)) {
    throw new Error(`Invalid ${label}: expected 32-byte 0x-prefixed hex string`);
  }
  return value as Hex;
}

function assertAddress(value: string, label: string): Address {
  if (!isAddress(value)) {
    throw new Error(`Invalid ${label}: expected 20-byte EVM address`);
  }
  return getAddress(value);
}

/**
 * Validates and normalizes a vanity hex pattern (prefix or suffix).
 * Strips an optional leading `0x`, enforces strict hexadecimal characters,
 * and caps length at `MAX_VANITY_HEX_LENGTH` (6).
 */
export function normalizeVanityHex(pattern: string | undefined, label: string): string {
  if (pattern === undefined || pattern === "") return "";
  const cleaned = pattern.trim().replace(/^0x/i, "");
  if (!HEX_CHARS_RE.test(cleaned)) {
    throw new Error(`Invalid ${label}: must contain only hexadecimal characters (0-9, a-f)`);
  }
  if (cleaned.length > MAX_VANITY_HEX_LENGTH) {
    throw new Error(`Invalid ${label}: maximum ${MAX_VANITY_HEX_LENGTH} hex characters allowed`);
  }
  return cleaned;
}

/**
 * Pure deterministic EVM CREATE2 address predictor.
 * Matches Solidity:
 * `address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))))`
 */
export function computeCreate2Address(
  deployer: Address,
  salt: Hex,
  initCodeHash: Hex,
): Address {
  const checkedDeployer = assertAddress(deployer, "deployer");
  const checkedSalt = assertBytes32(salt, "salt");
  const checkedInitCodeHash = assertBytes32(initCodeHash, "initCodeHash");
  const digest = keccak256(concatHex(["0xff", checkedDeployer, checkedSalt, checkedInitCodeHash]));
  return getAddress(slice(digest, 12));
}

/**
 * Computes the `deploySalt` used by DirectLaunchFactory:
 * `keccak256(abi.encode(creator, userSalt, launchNonce))`
 *
 * V1.3 replaced the global `launchNonce()` with a per-creator `creatorNonce(creator)`.
 * Pass the creator's current `creatorNonce(creator)` as `launchNonce`; the encoding is unchanged.
 */
export function computeDirectLaunchDeploySalt(
  creator: Address,
  userSalt: Hex,
  launchNonce: bigint,
): Hex {
  const checkedCreator = assertAddress(creator, "creator");
  const checkedSalt = assertBytes32(userSalt, "userSalt");
  if (launchNonce < 0n) {
    throw new Error("Invalid launchNonce: must be non-negative");
  }
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
      [checkedCreator, checkedSalt, launchNonce],
    ),
  );
}

/**
 * Computes the `initCodeHash` of LaunchpadToken deployed by DirectLaunchFactory.
 */
export function computeLaunchTokenInitCodeHash(
  name: string,
  symbol: string,
  factory: Address,
  creationCode: Hex = LAUNCHPAD_TOKEN_CREATION_CODE,
): Hex {
  const checkedFactory = assertAddress(factory, "factory");
  const initCode = concatHex([
    creationCode,
    encodeAbiParameters(
      [{ type: "string" }, { type: "string" }, { type: "address" }],
      [name, symbol, checkedFactory],
    ),
  ]);
  return keccak256(initCode);
}

/**
 * Synchronously mines a CREATE2 `bytes32` salt whose predicted address matches
 * the requested hex prefix and/or suffix.
 */
export function mineVanitySalt(options: MineVanitySaltOptions): MineVanitySaltResult {
  const deployer = assertAddress(options.deployer, "deployer");
  const initCodeHash = assertBytes32(options.initCodeHash, "initCodeHash");
  const rawPrefix = normalizeVanityHex(options.prefix, "prefix");
  const rawSuffix = normalizeVanityHex(options.suffix, "suffix");

  if (!rawPrefix && !rawSuffix) {
    throw new Error("At least one of prefix or suffix must be provided");
  }
  if (rawPrefix.length + rawSuffix.length > MAX_VANITY_HEX_LENGTH) {
    throw new Error(`Combined prefix and suffix cannot exceed ${MAX_VANITY_HEX_LENGTH} hex characters`);
  }

  const maxIterations = options.maxIterations ?? DEFAULT_MAX_VANITY_ITERATIONS;
  if (!Number.isInteger(maxIterations) || maxIterations <= 0 || maxIterations > MAX_VANITY_ITERATIONS) {
    throw new Error(`Invalid maxIterations: must be an integer between 1 and ${MAX_VANITY_ITERATIONS}`);
  }

  const startNonce = options.startNonce ?? 0n;
  if (startNonce < 0n) {
    throw new Error("Invalid startNonce: must be non-negative");
  }

  const caseSensitive = Boolean(options.caseSensitive);
  const targetPrefix = caseSensitive ? rawPrefix : rawPrefix.toLowerCase();
  const targetSuffix = caseSensitive ? rawSuffix : rawSuffix.toLowerCase();
  const transformSalt = options.transformSalt;

  const startedAt = Date.now();
  for (let i = 0; i < maxIterations; i++) {
    const candidateSalt = toHex(startNonce + BigInt(i), { size: 32 });
    const effectiveSalt = transformSalt ? transformSalt(candidateSalt) : candidateSalt;
    const address = computeCreate2Address(deployer, effectiveSalt, initCodeHash);
    const body = caseSensitive ? address.slice(2) : address.slice(2).toLowerCase();

    if (
      (!targetPrefix || body.startsWith(targetPrefix)) &&
      (!targetSuffix || body.endsWith(targetSuffix))
    ) {
      return {
        found: true,
        salt: candidateSalt,
        address,
        iterations: i + 1,
        elapsedMs: Date.now() - startedAt,
      };
    }
  }

  return {
    found: false,
    salt: null,
    address: null,
    iterations: maxIterations,
    elapsedMs: Date.now() - startedAt,
  };
}

/**
 * xBTC (8 decimals) on X Layer. Launches quoted in xBTC revert inside
 * LaunchMath.sqrtPriceX96FromAmounts when the new token address sorts above xBTC
 * (token is token1). Choosing a CREATE2 salt whose predicted token address is
 * below xBTC avoids the revert without redeploying contracts.
 */
export const XBTC_QUOTE_ADDRESS: Address = "0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f";

/** Default cap on salt bumps. Each bump succeeds with probability ~72% for xBTC. */
export const DEFAULT_MAX_XBTC_SALT_ATTEMPTS = 10_000;

/** True when `quote` is the xBTC quote token (case-insensitive). */
export function isXbtcQuote(quote: string | null | undefined): boolean {
  return typeof quote === "string" && quote.toLowerCase() === XBTC_QUOTE_ADDRESS.toLowerCase();
}

/**
 * True when `predictedToken` sorts below `quote`, i.e. the launch token is token0
 * in the Uniswap V3 pool. Only this ordering is safe for xBTC launches.
 */
export function isTokenBelowQuote(predictedToken: Address, quote: Address = XBTC_QUOTE_ADDRESS): boolean {
  return BigInt(predictedToken.toLowerCase()) < BigInt(quote.toLowerCase());
}

export interface XbtcSafeSaltOptions {
  /** DirectLaunchFactory address (3rd constructor arg to LaunchpadToken). */
  factory: Address;
  /** Dedicated LaunchpadTokenDeployer CREATE2 deployer address (defaults to LAUNCHPAD_TOKEN_DEPLOYER). */
  tokenDeployer?: Address;
  /** Optional override for LaunchpadToken creation bytecode (defaults to LAUNCHPAD_TOKEN_CREATION_CODE). */
  creationCode?: Hex;
  /** Launch creator (msg.sender of the launch transaction). */
  creator: Address;
  name: string;
  symbol: string;
  /** Current per-creator `creatorNonce(creator)` of the factory (V1.2: global `launchNonce()`). */
  launchNonce: bigint;
  /** Starting user salt (bytes32). Returned unchanged when it is already safe. */
  salt: Hex;
  /** Quote token. The guard only applies when this is xBTC. Defaults to xBTC. */
  quote?: Address;
  maxAttempts?: number;
}

export interface XbtcSafeSaltResult {
  /** Safe user salt to pass to the launch function. */
  salt: Hex;
  /** Predicted launch token address for `salt`. */
  predictedToken: Address;
  /** Number of salts checked, including the starting salt. */
  attempts: number;
  /** True when the starting salt had to be changed. */
  changed: boolean;
  /** True when the guard applies (quote is xBTC). */
  guarded: boolean;
}

/**
 * Predicts the launch token address for a user salt, matching DirectLaunchFactory.predictToken
 * via LaunchpadTokenDeployer.predict(name, symbol, deploySalt).
 * Note: `factory` is encoded as the 3rd constructor arg to LaunchpadToken, while `tokenDeployer`
 * is the CREATE2 deployer address.
 */
export function predictLaunchTokenAddress(
  factory: Address,
  creator: Address,
  name: string,
  symbol: string,
  salt: Hex,
  launchNonce: bigint,
  tokenDeployer: Address = LAUNCHPAD_TOKEN_DEPLOYER,
  creationCode: Hex = LAUNCHPAD_TOKEN_CREATION_CODE,
): Address {
  const deploySalt = computeDirectLaunchDeploySalt(creator, salt, launchNonce);
  const initCodeHash = computeLaunchTokenInitCodeHash(name, symbol, factory, creationCode);
  return computeCreate2Address(tokenDeployer, deploySalt, initCodeHash);
}

function bumpSalt(salt: Hex): Hex {
  return toHex((BigInt(salt) + 1n) & ((1n << 256n) - 1n), { size: 32 });
}

/**
 * Returns a user salt whose predicted launch token address is below xBTC.
 * When `quote` is not xBTC the input salt is returned unchanged.
 * The starting salt is kept if it is already safe; otherwise the salt is
 * incremented until the predicted token sorts below xBTC.
 */
export function findXbtcSafeLaunchSalt(options: XbtcSafeSaltOptions): XbtcSafeSaltResult {
  const factory = assertAddress(options.factory, "factory");
  const creator = assertAddress(options.creator, "creator");
  const startSalt = assertBytes32(options.salt, "salt");
  const quote = options.quote ?? XBTC_QUOTE_ADDRESS;
  const tokenDeployer = options.tokenDeployer ? assertAddress(options.tokenDeployer, "tokenDeployer") : LAUNCHPAD_TOKEN_DEPLOYER;
  const creationCode = options.creationCode ?? LAUNCHPAD_TOKEN_CREATION_CODE;
  const predict = (salt: Hex) =>
    predictLaunchTokenAddress(factory, creator, options.name, options.symbol, salt, options.launchNonce, tokenDeployer, creationCode);

  if (!isXbtcQuote(quote)) {
    return { salt: startSalt, predictedToken: predict(startSalt), attempts: 1, changed: false, guarded: false };
  }

  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_XBTC_SALT_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new Error("Invalid maxAttempts: must be a positive integer");
  }

  let salt = startSalt;
  for (let attempts = 1; attempts <= maxAttempts; attempts++) {
    const predictedToken = predict(salt);
    if (isTokenBelowQuote(predictedToken, XBTC_QUOTE_ADDRESS)) {
      return { salt, predictedToken, attempts, changed: salt.toLowerCase() !== startSalt.toLowerCase(), guarded: true };
    }
    salt = bumpSalt(salt);
  }
  throw new Error(`Could not find an xBTC-safe launch salt within ${maxAttempts} attempts`);
}


