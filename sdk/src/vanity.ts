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

/** Maximum combined hex characters allowed for browser-safe vanity mining. */
export const MAX_VANITY_HEX_LENGTH = 6;

/** Default iteration cap when mining a vanity salt. */
export const DEFAULT_MAX_VANITY_ITERATIONS = 250_000;

/** Hard upper bound on iterations per mineVanitySalt call. */
export const MAX_VANITY_ITERATIONS = 5_000_000;

/** Compiled creation bytecode of LaunchpadToken (verified against X Layer mainnet DirectLaunchFactory). */
export const LAUNCHPAD_TOKEN_CREATION_CODE: Hex = "0x6080604052346103df57610b9d80380380610019816103e3565b9283398101906060818303126103df5780516001600160401b0381116103df5782610045918301610408565b60208201519092906001600160401b0381116103df57604091610069918401610408565b9101516001600160a01b038116908190036103df5782516001600160401b0381116102e557600354600181811c911680156103d5575b60208210146102c757601f8111610367575b506020601f821160011461030457819293945f926102f9575b50508160011b915f199060031b1c1916176003555b81516001600160401b0381116102e557600454600181811c911680156102db575b60208210146102c757601f8111610259575b50602092601f82116001146101f857928192935f926101ed575b50508160011b915f199060031b1c1916176004555b80156101da576002546b033b2e3c9fd0803ce800000081018091116101c657600255805f525f60205260405f206b033b2e3c9fd0803ce800000081540190555f7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60206040516b033b2e3c9fd0803ce80000008152a3604051610743908161045a8239f35b634e487b7160e01b5f52601160045260245ffd5b63ec442f0560e01b5f525f60045260245ffd5b015190505f8061012c565b601f1982169360045f52805f20915f5b8681106102415750836001959610610229575b505050811b01600455610141565b01515f1960f88460031b161c191690555f808061021b565b91926020600181928685015181550194019201610208565b818111156101125760045f52601f820160051c7f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b602084106102bf575b81601f9101920160051c03905f5b8281106102b2575050610112565b5f828201556001016102a4565b5f9150610296565b634e487b7160e01b5f52602260045260245ffd5b90607f1690610100565b634e487b7160e01b5f52604160045260245ffd5b015190505f806100ca565b601f1982169060035f52805f20915f5b81811061034f57509583600195969710610337575b505050811b016003556100df565b01515f1960f88460031b161c191690555f8080610329565b9192602060018192868b015181550194019201610314565b818111156100b15760035f52601f820160051c7fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b602084106103cd575b81601f9101920160051c03905f5b8281106103c05750506100b1565b5f828201556001016103b2565b5f91506103a4565b90607f169061009f565b5f80fd5b6040519190601f01601f191682016001600160401b038111838210176102e557604052565b81601f820112156103df578051906001600160401b0382116102e557610437601f8301601f19166020016103e3565b92828452602083830101116103df57815f9260208093018386015e830101529056fe6080806040526004361015610012575f80fd5b5f3560e01c90816306fdde031461040457508063095ea7b31461035c57806318160ddd1461033f57806323b872dd14610307578063313ce567146102ec57806332cb6b0c146102c657806342966c68146102a957806370a082311461027257806379cc67901461024057806395d89b4114610125578063a9059cbb146100f45763dd62ed3e146100a0575f80fd5b346100f05760403660031901126100f0576100b96104fd565b6100c1610513565b6001600160a01b039182165f908152600160209081526040808320949093168252928352819020549051908152f35b5f80fd5b346100f05760403660031901126100f05761011a6101106104fd565b60243590336105cc565b602060405160018152f35b346100f0575f3660031901126100f0576040515f6004548060011c90600181168015610236575b6020831081146102225782855290811561020657506001146101b1575b50819003601f01601f191681019067ffffffffffffffff82118183101761019d57610199829182604052826104d3565b0390f35b634e487b7160e01b5f52604160045260245ffd5b905060045f527f8a35acfbc15ff81a39ae7d344fd709f28e8600b4aa8c65c6b64bfe7fe36bd19b5f905b8282106101f057506020915082010182610169565b60018160209254838588010152019101906101db565b90506020925060ff191682840152151560051b82010182610169565b634e487b7160e01b5f52602260045260245ffd5b91607f169161014c565b346100f05760403660031901126100f05761027061025c6104fd565b6024359061026b823383610529565b610689565b005b346100f05760203660031901126100f0576001600160a01b036102936104fd565b165f525f602052602060405f2054604051908152f35b346100f05760203660031901126100f05761027060043533610689565b346100f0575f3660031901126100f05760206040516b033b2e3c9fd0803ce80000008152f35b346100f0575f3660031901126100f057602060405160128152f35b346100f05760603660031901126100f05761011a6103236104fd565b61032b610513565b6044359161033a833383610529565b6105cc565b346100f0575f3660031901126100f0576020600254604051908152f35b346100f05760403660031901126100f0576103756104fd565b6024359033156103f1576001600160a01b03169081156103de57335f52600160205260405f20825f526020528060405f20556040519081527f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b92560203392a3602060405160018152f35b634a1406b160e11b5f525f60045260245ffd5b63e602df0560e01b5f525f60045260245ffd5b346100f0575f3660031901126100f0575f6003548060011c906001811680156104c9575b6020831081146102225782855290811561020657506001146104745750819003601f01601f191681019067ffffffffffffffff82118183101761019d57610199829182604052826104d3565b905060035f527fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b5f905b8282106104b357506020915082010182610169565b600181602092548385880101520191019061049e565b91607f1691610428565b602060409281835280519182918282860152018484015e5f828201840152601f01601f1916010190565b600435906001600160a01b03821682036100f057565b602435906001600160a01b03821682036100f057565b6001600160a01b039081165f818152600160209081526040808320948616835293905291909120549291905f198410610563575b50505050565b8284106105a95780156103f1576001600160a01b038216156103de575f52600160205260405f209060018060a01b03165f5260205260405f20910390555f80808061055d565b508290637dc7a0d960e11b5f5260018060a01b031660045260245260445260645ffd5b6001600160a01b0316908115610676576001600160a01b031691821561066357815f525f60205260405f205481811061064a57817fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef92602092855f525f84520360405f2055845f525f825260405f20818154019055604051908152a3565b8263391434e360e21b5f5260045260245260445260645ffd5b63ec442f0560e01b5f525f60045260245ffd5b634b637e8f60e11b5f525f60045260245ffd5b9091906001600160a01b0316801561067657805f525f60205260405f20548381106106f3576020845f94957fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef938587528684520360408620558060025403600255604051908152a3565b915063391434e360e21b5f5260045260245260445260645ffdfea2646970667358221220297c130fa948202e81bb9b34077949b061176c6962ebfd3da7eb29d8cac81d8e64736f6c63430008210033";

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
  /** DirectLaunchFactory address (the CREATE2 deployer). */
  factory: Address;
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

/** Predicts the launch token address for a user salt, matching DirectLaunchFactory.predictToken. */
export function predictLaunchTokenAddress(
  factory: Address,
  creator: Address,
  name: string,
  symbol: string,
  salt: Hex,
  launchNonce: bigint,
): Address {
  const deploySalt = computeDirectLaunchDeploySalt(creator, salt, launchNonce);
  const initCodeHash = computeLaunchTokenInitCodeHash(name, symbol, factory);
  return computeCreate2Address(factory, deploySalt, initCodeHash);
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
  const predict = (salt: Hex) =>
    predictLaunchTokenAddress(factory, creator, options.name, options.symbol, salt, options.launchNonce);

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
