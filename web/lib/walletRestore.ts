/** Decides whether a visitor has a wallet session worth loading the wallet code for. */
const SIGNED_IN_KEY = "okpad.wallet.signed-in";
/** Privy keeps these only while someone is signed in, or while a sign-in is half done. */
const PRIVY_KEYS = ["privy:token", "privy:id_token", "privy:refresh_token", "privy:state_code"];

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** `hints` is the page address query and the cookies, joined. */
export function hasSavedSignIn(hints: string, from: Store | null = store()): boolean {
  // X sign-in comes back to the page with its result in the address.
  if (/[?&]privy_oauth_(code|state|provider)=/.test(hints)) return true;
  if (/privy-(session|token)=/.test(hints)) return true;
  if (!from) return false;
  try {
    return [SIGNED_IN_KEY, ...PRIVY_KEYS].some((key) => Boolean(from.getItem(key)));
  } catch {
    return false;
  }
}

export function rememberSignIn() {
  try {
    store()?.setItem(SIGNED_IN_KEY, "1");
  } catch {
    /* private mode: the session is found again through Privy's own keys */
  }
}

export function forgetSignIn() {
  try {
    store()?.removeItem(SIGNED_IN_KEY);
  } catch {
    /* nothing saved */
  }
}
