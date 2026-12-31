"use client";

import { useEffect, useRef, useState } from "react";
import { isAddress, type Address, type Hex } from "viem";
import type { ChainKey } from "@/lib/chains";
import { LAUNCHPAD_ADDRESS, ZERO_ADDRESS , LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS} from "@/lib/config";
import { sanitizeLaunchText } from "@/lib/metadata";
import { getPublicClient } from "@/lib/rpc";
import {
  MAX_VANITY_HEX_LENGTH,
  computeDirectLaunchDeploySalt,
  computeLaunchTokenInitCodeHash,
  mineVanitySalt,
  normalizeVanityHex,
} from "@/lib/vanity";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const TOKEN_DEPLOYER_ABI = [
  {
    type: "function",
    name: "tokenDeployer",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
] as const;

const CREATOR_NONCE_ABI = [
  {
    type: "function",
    name: "creatorNonce",
    stateMutability: "view",
    inputs: [{ name: "creator", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

const CHUNK_SIZE = 1_500;
const UI_MAX_ITERATIONS = 500_000;
const QUICK_SUFFIXES = ["0000", "0cad", "beef", "cafe"] as const;

export function VanitySaltMiner({
  chainKey,
  creator,
  tokenName,
  tokenSymbol,
  currentSalt,
  onSaltMined,
}: {
  chainKey: ChainKey;
  creator: Address | null;
  tokenName: string;
  tokenSymbol: string;
  currentSalt: Hex | "";
  onSaltMined: (salt: Hex | "") => void;
}) {
  const { tx } = useLocale();
  const [open, setOpen] = useState(false);
  const [suffix, setSuffix] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [mining, setMining] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [ratePerSec, setRatePerSec] = useState(0);
  const [predictedAddress, setPredictedAddress] = useState<Address | null>(null);
  const [error, setError] = useState("");
  const cancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  function stopMining() {
    cancelledRef.current = true;
    setMining(false);
  }

  async function startMining() {
    setError("");
    setPredictedAddress(null);

    let cleanName = "";
    let cleanSymbol = "";
    try {
      cleanName = sanitizeLaunchText(tokenName, 32);
      cleanSymbol = sanitizeLaunchText(tokenSymbol, 12);
    } catch (err) {
      setError(err instanceof Error ? err.message : tx(en.VanitySaltMiner.invalidTokenNameOrSymbol));
      return;
    }
    if (!creator) {
      setError("Connect your wallet first to generate a custom token address.");
      return;
    }
    if (!cleanName || !cleanSymbol) {
      setError("Enter a token name and symbol first.");
      return;
    }
    if (!isAddress(LAUNCHPAD_ADDRESS) || LAUNCHPAD_ADDRESS === ZERO_ADDRESS) {
      setError("Custom addresses are not available on this network yet.");
      return;
    }

    let cleanSuffix = "";
    try {
      cleanSuffix = normalizeVanityHex(suffix, "suffix");
      if (!cleanSuffix) {
        setError("Enter 1–6 hex characters (0–9, a–f) for your custom address ending.");
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tx(en.VanitySaltMiner.useOnlyHexCharacters0));
      return;
    }

    cancelledRef.current = false;
    setMining(true);
    setAttempts(0);
    setRatePerSec(0);

    try {
      const factory = LAUNCHPAD_ADDRESS as Address;
      const client = getPublicClient(chainKey);
      const [launchNonce, onChainDeployer] = await Promise.all([
        client.readContract({
          address: factory,
          abi: CREATOR_NONCE_ABI,
          functionName: "creatorNonce",
          args: [creator],
        }) as Promise<bigint>,
        (
          client.readContract({
            address: factory,
            abi: TOKEN_DEPLOYER_ABI,
            functionName: "tokenDeployer",
          }) as Promise<Address>
        ).catch(() => null),
      ]);
      const tokenDeployer = (onChainDeployer || LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS) as Address;

      if (cancelledRef.current) return;

      const initCodeHash = computeLaunchTokenInitCodeHash(cleanName, cleanSymbol, factory);
      const transformSalt = (candidate: Hex) =>
        computeDirectLaunchDeploySalt(creator, candidate, launchNonce);

      const randBytes = new Uint8Array(8);
      crypto.getRandomValues(randBytes);
      let cursor = BigInt(
        "0x" + Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join(""),
      );

      let totalTried = 0;
      const startedAt = performance.now();

      while (!cancelledRef.current && totalTried < UI_MAX_ITERATIONS) {
        const remaining = UI_MAX_ITERATIONS - totalTried;
        const batch = Math.min(CHUNK_SIZE, remaining);

        const res = mineVanitySalt({
          deployer: tokenDeployer,
          initCodeHash,
          suffix: cleanSuffix,
          caseSensitive,
          maxIterations: batch,
          startNonce: cursor,
          transformSalt,
        });

        totalTried += res.iterations;
        cursor += BigInt(res.iterations);
        const elapsedSec = Math.max(0.001, (performance.now() - startedAt) / 1000);
        setAttempts(totalTried);
        setRatePerSec(Math.round(totalTried / elapsedSec));

        if (res.found && res.salt && res.address) {
          setPredictedAddress(res.address);
          onSaltMined(res.salt);
          setMining(false);
          return;
        }

        // Yield back to the browser event loop so the UI stays responsive
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }

      if (!cancelledRef.current) {
        setError(
          `No match found within ${UI_MAX_ITERATIONS.toLocaleString()} attempts. Try a shorter suffix (2–4 hex chars).`,
        );
      }
    } catch (err) {
      if (!cancelledRef.current) {
        setError(err instanceof Error ? err.message : tx(en.VanitySaltMiner.couldNotGenerateACustom));
      }
    } finally {
      setMining(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-left text-xs font-medium text-ink"
      >
        <span><T k="VanitySaltMiner.customTokenAddressOptional" /></span>
        <span className="tabular text-mute">{open ? tx(en.OwnerModerationPanel.hide) : currentSalt ? tx(en.VanitySaltMiner.customEndingSet) : tx(en.VanitySaltMiner.configure)}</span>
      </button>

      {open ? (
        <div className="mt-3 space-y-2.5 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={suffix}
              onChange={(e) => setSuffix(e.target.value.replace(/^0x/i, "").slice(0, MAX_VANITY_HEX_LENGTH))}
              disabled={mining}
              placeholder={tx(en.VanitySaltMiner.addressEndingEG0cad)}
              aria-label={tx(en.VanitySaltMiner.customAddressEnding)}
              className="min-w-0 flex-1 rounded-lg border border-line bg-card px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-mute focus:border-chrome focus:outline-none"
            />
            {mining ? (
              <button
                type="button"
                onClick={stopMining}
                className="rounded-lg border border-sell px-3 py-1.5 text-xs font-medium text-sell"
              ><T k="VanitySaltMiner.stop" /></button>
            ) : (
              <button
                type="button"
                onClick={startMining}
                className="rounded-lg bg-cta hover:bg-cta-hover px-3 py-1.5 text-xs font-semibold text-cta-ink"
              ><T k="VanitySaltMiner.findAddress" /></button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SUFFIXES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={mining}
                  onClick={() => setSuffix(preset)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                    suffix.toLowerCase() === preset ? "border-chrome text-chrome" : "border-line text-mute hover:text-ink"
                  }`}
                >
                  …{preset}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-mute">
              <input
                type="checkbox"
                checked={caseSensitive}
                disabled={mining}
                onChange={(e) => setCaseSensitive(e.target.checked)}
                className="accent-chrome"
              />
              
              <T k="VanitySaltMiner.caseSensitive" />
            </label>
          </div>

          {mining || attempts > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-mute tabular">
              <span>{mining ? tx(en.VanitySaltMiner.searchingLocallyInYourBrowser) : tx(en.VanitySaltMiner.searchComplete)}</span>
              <span><T k="VanitySaltMiner.triesSec" vars={{ v0: attempts.toLocaleString(), v1: ratePerSec.toLocaleString() }} /></span>
            </div>
          ) : null}

          {predictedAddress && currentSalt ? (
            <div className="space-y-1 rounded-lg border border-line bg-card px-2.5 py-2 font-mono text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-mute"><T k="VanitySaltMiner.yourCustomTokenAddress" /></span>
                <button
                  type="button"
                  onClick={() => {
                    setPredictedAddress(null);
                    onSaltMined("");
                  }}
                  className="font-sans text-[11px] text-cobalt hover:underline"
                ><T k="ReferralsPanel.clear" /></button>
              </div>
              <div className="break-all text-emerald">{predictedAddress}</div>
              
            </div>
          ) : null}

          {error ? <p className="text-xs text-sell">{tx(error)}</p> : null}

          <p className="text-[11px] text-mute"><T k="VanitySaltMiner.upToHexCharacters0" vars={{ v0: MAX_VANITY_HEX_LENGTH }} /></p>
        </div>
      ) : null}
    </div>
  );
}

