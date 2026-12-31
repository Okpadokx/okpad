"use client";

import { useState } from "react";
import type { Hex } from "viem";
import { CopyButton, LongField, saveFile, textLink, Tick } from "@/components/map/chests/parts";
import type { CommanderKey } from "@/lib/commanderKey";
import { keyName, readPublicKey } from "@/lib/chestOrder";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

/** The key code runs only here and in the order form, so it loads when somebody asks for a key. */
const keyCode = () => import("@/lib/commanderKey");

export type ChosenKey = { publicKey: Hex; keyHash: Hex; /** False until a new key was saved. */ ready: boolean; /** Keeps the secret in this browser, when that was ticked. */ keep: () => Promise<void> };

/** Choosing the commander: make a key in this browser, or paste one. Only the public half leaves this component. */
export function KeySetup({ about, onChange }: { about: string; onChange: (key: ChosenKey | null) => void }) {
  const { t } = useLocale();
  const [way, setWay] = useState<"" | "new" | "paste">("");
  const [made, setMade] = useState<CommanderKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(false);
  const [pasted, setPasted] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(false);

  const tell = (key: CommanderKey, ready: boolean, keepIt: boolean) =>
    onChange({ publicKey: key.publicKey, keyHash: key.keyHash, ready, keep: async () => { if (keepIt) (await keyCode()).rememberKey(key); } });

  async function create() {
    setProblem("");
    setLoading(true);
    try {
      const key = (await keyCode()).createKey();
      setWay("new");
      setMade(key);
      setSaved(false);
      setRemember(false);
      tell(key, false, false);
    } catch {
      setProblem("This browser couldn't make a key. Reload the page, or use a current browser.");
    } finally {
      setLoading(false);
    }
  }

  async function paste(text: string) {
    setPasted(text);
    setProblem("");
    setName("");
    onChange(null);
    if (!text.trim()) return;
    try {
      const { readKey } = await keyCode();
      const { keccak256 } = await import("viem");
      const own = readKey(text);
      const publicKey = own?.publicKey ?? readPublicKey(text);
      if (!publicKey) return setProblem("This is not a commander key. It starts with okpad-commander-, or it is a public key that starts with 0x.");
      const keyHash = own?.keyHash ?? keccak256(publicKey);
      setName(keyName(keyHash));
      onChange({ publicKey, keyHash, ready: true, keep: async () => undefined });
    } catch {
      setProblem("The key couldn't be read. Reload the page and try again.");
    }
  }

  return (
    <div className="mt-4">
      <p className="text-[13px] text-mute"><T>Commander key</T></p>
      <p className="mt-1 text-[13px] leading-relaxed text-mute"><T>Whoever holds this key gives the orders. It is a secret code, not a wallet, and it holds no OKB.</T></p>
      <div className="mt-1 flex flex-wrap gap-x-5">
        <button type="button" className={`${textLink} ${way === "new" ? "text-ink" : ""}`} disabled={loading} onClick={() => void create()}>
          {loading ? t("Making a key…") : made && way === "new" ? t("Make another key") : t("Create a new key")}
        </button>
        <button type="button" className={`${textLink} ${way === "paste" ? "text-ink" : ""}`} onClick={() => { setWay("paste"); setMade(null); void paste(pasted); }}>
          <T>Use a key I have</T>
        </button>
      </div>

      {way === "new" && made ? (
        <>
          <LongField id="new-key" label={t`Your new key, ${keyName(made.keyHash)}`} value={made.code} readOnly />
          <p className="mt-2 text-[13px] leading-relaxed text-amber-300">
            <T>Save it now. It was made in this browser and OKPad has no copy. Anyone who gets it can spend this war chest on tiles, up to the limit per order, and can profit from that if they hold the coin.</T>
          </p>
          <div className="mt-1 flex flex-wrap gap-x-5">
            <button type="button" className={textLink} onClick={() => void keyCode().then(({ keyFile }) => saveFile(`okpad-commander-${keyName(made.keyHash).replace(" ", "-").toLowerCase()}.txt`, keyFile(made, about)))}>
              <T>Save as a file</T>
            </button>
            <CopyButton text={() => made.code}><T>Copy the key</T></CopyButton>
          </div>
          <Tick checked={saved} onChange={(on) => { setSaved(on); tell(made, on, remember); }}>
            <T>I saved this key somewhere safe.</T>
          </Tick>
          <Tick checked={remember} onChange={(on) => { setRemember(on); tell(made, saved, on); }}>
            <T>Also keep it in this browser. Anyone who uses this browser can then give orders.</T>
          </Tick>
        </>
      ) : null}
      {way === "paste" ? (
        <>
          <LongField id="have-key" label={t("Commander key, or only its public key")} value={pasted} onChange={(text) => void paste(text)} problem={problem || null} />
          {name ? <p className="mt-1.5 text-[13px] text-mute"><T>Key {v(name)}</T></p> : <p className="mt-1.5 text-[13px] leading-relaxed text-mute"><T>Someone else giving the orders? Ask them for the public key. They keep the secret one.</T></p>}
        </>
      ) : problem ? (
        <p className="mt-2 text-[13px] text-sell" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
