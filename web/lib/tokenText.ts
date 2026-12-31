/**
 * Display cleaning for text that anyone can store on chain (token names, tickers, descriptions).
 * Removes characters that are invisible or that reorder text, because they let one token look like
 * another. Normal letters of every script and joined emoji are kept.
 */

// Blank-looking characters that Unicode does not class as "format" characters.
const BLANKS = /[\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\u{e0100}-\u{e01ef}]/gu;
const JOINER = "\u200d";
const NON_JOINER = "\u200c";

/** Removes control, invisible and direction-changing characters. */
export function stripHiddenChars(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "").replace(BLANKS, "");
  return text.replace(/\p{Cf}/gu, (ch, offset: number) => {
    const before = text.slice(Math.max(0, offset - 4), offset);
    const after = text.slice(offset + ch.length, offset + ch.length + 2);
    // Family and profession emoji are several emoji joined by U+200D.
    if (ch === JOINER && /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]$/u.test(before) && /^\p{Extended_Pictographic}/u.test(after)) return ch;
    // Persian and Urdu spelling needs U+200C between letters.
    if (ch === NON_JOINER && /\p{Script=Arabic}$/u.test(before) && /^\p{Script=Arabic}/u.test(after)) return ch;
    return "";
  });
}

/** One line of display text, at most `max` visible characters, with stacked accents limited. */
export function cleanDisplayText(raw: unknown, max: number): string {
  if (typeof raw !== "string" || !Number.isFinite(max) || max < 1) return "";
  max = Math.floor(max);
  const text = stripHiddenChars(raw.slice(0, 4_096))
    .replace(/\s+/gu, " ")
    .replace(/(\p{M}{3})\p{M}+/gu, "$1")
    .trim();
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join("") + "\u2026";
}
