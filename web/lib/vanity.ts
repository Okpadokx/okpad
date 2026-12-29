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
import { LAUNCHPAD_TOKEN_CREATION_CODE, LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS } from "./config";

/** Maximum combined hex characters allowed for browser-safe vanity mining. */
export const MAX_VANITY_HEX_LENGTH = 6;

/** Default iteration cap when mining a vanity salt. */
export const DEFAULT_MAX_VANITY_ITERATIONS = 250_000;

/** Hard upper bound on iterations per mineVanitySalt call. */
export const MAX_VANITY_ITERATIONS = 5_000_000;

export { LAUNCHPAD_TOKEN_CREATION_CODE };

/** Default LaunchpadTokenDeployer CREATE2 deployer address (single config source: web/lib/config.ts). */
export const LAUNCHPAD_TOKEN_DEPLOYER: Address = LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS as Address;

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
  /** Current `launchNonce()` of the factory. */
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

