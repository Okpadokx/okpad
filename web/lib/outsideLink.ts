/**
 * The real host of a link someone else wrote, or null when it must not be opened. URL turns look-alike
 * letters into their "xn--" form, so a fake of a known site can't pass for it here.
 */
export function linkHost(href: string | null | undefined): string | null {
  try {
    const url = new URL(href ?? "");
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** "x.com/name" or "t.me/name": where an X or Telegram link really goes, short enough for one line. */
export function linkLabel(href: string): string {
  const host = linkHost(href);
  if (!host) return "";
  const text = host + new URL(href).pathname.replace(/\/+$/, "");
  return text.length > 34 ? text.slice(0, 33) + "\u2026" : text;
}
