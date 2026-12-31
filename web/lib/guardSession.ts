/** The wallet the page is showing right now. Kept apart from txGuard.ts so every page can set it cheaply. */
let shown: string | null | undefined;

/** Undefined means nothing has reported a wallet yet. Null means the wallet was disconnected. */
export function setGuardSession(account: string | null | undefined) {
  shown = account;
}

export function guardSession(): string | null | undefined {
  return shown;
}
