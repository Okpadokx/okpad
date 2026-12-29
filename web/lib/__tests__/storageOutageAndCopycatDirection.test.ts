import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clearOwnerHiddenCache,
  HIDDEN_LIST_READ_BUDGET_MS,
  MemoryModerationStore,
  readOwnerHiddenTokens,
  setModerationStoreForTests,
  UpstashModerationStore,
  VercelBlobModerationStore,
  type BlobSdkLike,
} from "../moderation.ts";
import { compareLaunchOrder, findCopycatMatches, withLaunchOrder, HIDDEN_TEST_TOKEN_LABELS, type CopycatTarget } from "../copycat.ts";

const HIDDEN = "0x1111111111111111111111111111111111111111";

function hangingStore() {
  const store = new MemoryModerationStore();
  let calls = 0;
  store.listHidden = () => {
    calls++;
    return new Promise<never>(() => {});
  };
  return { store, calls: () => calls };
}

async function resolvesWithin<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("still pending after " + ms + "ms")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

test("a moderation store that never answers cannot hang the hidden-token read", async () => {
  clearOwnerHiddenCache();
  const { store } = hangingStore();
  setModerationStoreForTests(store);
  try {
    const started = Date.now();
    const hidden = await resolvesWithin(readOwnerHiddenTokens(), HIDDEN_LIST_READ_BUDGET_MS + 2_000);
    assert.equal(hidden.size, 0);
    assert.ok(Date.now() - started >= HIDDEN_LIST_READ_BUDGET_MS - 50, "waited for the budget before failing open");
  } finally {
    setModerationStoreForTests(undefined);
    clearOwnerHiddenCache();
  }
});

test("after a slow read, later requests fail open immediately instead of waiting again", async () => {
  clearOwnerHiddenCache();
  const { store, calls } = hangingStore();
  setModerationStoreForTests(store);
  try {
    await resolvesWithin(readOwnerHiddenTokens(), HIDDEN_LIST_READ_BUDGET_MS + 2_000);
    const started = Date.now();
    const hidden = await resolvesWithin(readOwnerHiddenTokens(), 500);
    assert.equal(hidden.size, 0);
    assert.ok(Date.now() - started < 500);
    assert.equal(calls(), 1, "no second storage call during the backoff");
  } finally {
    setModerationStoreForTests(undefined);
    clearOwnerHiddenCache();
  }
});

test("a storage error fails open, and the last known hidden list is kept", async () => {
  clearOwnerHiddenCache();
  const store = new MemoryModerationStore();
  await store.setHidden(HIDDEN, true);
  setModerationStoreForTests(store);
  try {
    assert.deepEqual([...(await readOwnerHiddenTokens())], [HIDDEN.toLowerCase()]);
    store.listHidden = async () => {
      throw new Error("storage down");
    };
    const realNow = Date.now;
    Date.now = () => realNow() + 11_000; // the 10 s cache has expired
    try {
      assert.deepEqual([...(await readOwnerHiddenTokens())], [HIDDEN.toLowerCase()], "keeps the last known list");
    } finally {
      Date.now = realNow;
    }
  } finally {
    setModerationStoreForTests(undefined);
    clearOwnerHiddenCache();
  }
});

test("storage requests carry an abort signal so a stalled connection is cut off", async () => {
  const signals: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    signals.push(init?.signal);
    return new Response(JSON.stringify({ result: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await new UpstashModerationStore("https://kv.example.invalid", "t").listHidden();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(signals.length, 1);
  assert.ok(signals[0] instanceof AbortSignal);

  const blobSignals: unknown[] = [];
  const sdk = {
    async put() {
      return { url: "", pathname: "" };
    },
    async get() {
      return null;
    },
    async list(options: { abortSignal?: AbortSignal }) {
      blobSignals.push(options.abortSignal);
      return { blobs: [] };
    },
    async del() {},
  } as unknown as BlobSdkLike;
  await new VercelBlobModerationStore("t", sdk).listHidden();
  assert.equal(blobSignals.length, 1);
  assert.ok(blobSignals[0] instanceof AbortSignal);
});

test("the homepage fallback does not wait forever on /api/moderation", () => {
  const source = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(source, /fetch\("\/api\/moderation", \{ cache: "no-store", signal: AbortSignal\.timeout\(/);
});

const ORIGINAL: CopycatTarget = {
  kind: "okpad-token",
  name: "Moon Cat",
  symbol: "MCAT",
  address: "0x00000000000000000000000000000000000000a1",
  launchIndex: 3,
  createdAt: "1000",
};
const COPY: CopycatTarget = {
  kind: "okpad-token",
  name: "Moon Cat",
  symbol: "MCAT",
  address: "0x00000000000000000000000000000000000000b2",
  launchIndex: 9,
  createdAt: "2000",
};

test("only the later token is flagged as a copy of the earlier one", () => {
  const directory = [ORIGINAL, COPY];
  const originalPage = findCopycatMatches({ name: ORIGINAL.name, symbol: ORIGINAL.symbol, address: ORIGINAL.address }, directory);
  assert.deepEqual(originalPage, [], "the original must not be labelled a copy of its later copy");

  const copyPage = findCopycatMatches({ name: COPY.name, symbol: COPY.symbol, address: COPY.address }, directory);
  assert.ok(copyPage.length > 0, "the later copy is flagged");
  assert.ok(copyPage.every((m) => m.targetAddress === ORIGINAL.address));
});

test("with three launches of the same name, each is only compared with earlier ones", () => {
  const third: CopycatTarget = { ...COPY, address: "0x00000000000000000000000000000000000000c3", launchIndex: 12 };
  const directory = [ORIGINAL, COPY, third];
  assert.equal(findCopycatMatches({ name: "Moon Cat", symbol: "MCAT", address: ORIGINAL.address }, directory).length, 0);
  const second = findCopycatMatches({ name: "Moon Cat", symbol: "MCAT", address: COPY.address }, directory);
  assert.deepEqual([...new Set(second.map((m) => m.targetAddress))], [ORIGINAL.address]);
  const last = findCopycatMatches({ name: "Moon Cat", symbol: "MCAT", address: third.address }, directory);
  // One line per copied name is shown, and it names the earliest launch.
  assert.ok(last.length > 0);
  assert.deepEqual([...new Set(last.map((m) => m.targetAddress))], [ORIGINAL.address]);
});

test("the launch form still warns about every existing token", () => {
  const matches = findCopycatMatches({ name: "Moon Cat", symbol: "MCAT" }, [ORIGINAL, COPY]);
  assert.ok(matches.length > 0);
});

test("launch time decides direction when the launch position is missing", () => {
  const a = { ...ORIGINAL, launchIndex: undefined };
  const b = { ...COPY, launchIndex: undefined };
  assert.equal(findCopycatMatches({ name: a.name, symbol: a.symbol, address: a.address }, [a, b]).length, 0);
  assert.ok(findCopycatMatches({ name: b.name, symbol: b.symbol, address: b.address }, [a, b]).length > 0);
  assert.equal(compareLaunchOrder({ createdAt: "5" }, { createdAt: "5" }), 0);
  assert.equal(compareLaunchOrder({}, { createdAt: "5" }), null);
});

test("across two factories launch time decides, and the list position only breaks ties inside one factory", () => {
  const f1 = "0x00000000000000000000000000000000000000F1";
  const f2 = "0x00000000000000000000000000000000000000F2";
  // An older token of the earlier factory listed after a newer token of the current one.
  const older = { ...ORIGINAL, factory: f1, launchIndex: 9, createdAt: "1000" };
  const newer = { ...COPY, factory: f2, launchIndex: 0, createdAt: "2000" };
  assert.equal(findCopycatMatches({ name: older.name, symbol: older.symbol, address: older.address }, [newer, older]).length, 0);
  assert.ok(findCopycatMatches({ name: newer.name, symbol: newer.symbol, address: newer.address }, [newer, older]).length > 0);

  const at = (factory: string, launchIndex: number, createdAt?: string) => ({ factory, launchIndex, createdAt });
  assert.equal(compareLaunchOrder(at(f1, 1, "5"), at(f1.toLowerCase(), 2, "5")), -1);
  assert.equal(compareLaunchOrder(at(f1, 1, "5"), at(f2, 2, "5")), 0);
  assert.equal(compareLaunchOrder(at(f1, 1), at(f1, 2)), -1);
  assert.equal(compareLaunchOrder(at(f1, 1), at(f2, 2)), null);
});

test("an existing token whose launch order is unknown is not labelled a copycat of another OKPad token", () => {
  const a = { ...ORIGINAL, launchIndex: undefined, createdAt: undefined };
  const b = { ...COPY, launchIndex: undefined, createdAt: undefined };
  assert.equal(findCopycatMatches({ name: a.name, symbol: a.symbol, address: a.address }, [a, b]).length, 0);
});

test("built-in hidden test token labels get their launch order from the directory", () => {
  const hidden = HIDDEN_TEST_TOKEN_LABELS[0]!;
  const enriched = withLaunchOrder(HIDDEN_TEST_TOKEN_LABELS, [{ ...hidden, launchIndex: 4, createdAt: "1500" }]);
  assert.equal(enriched[0]!.launchIndex, 4);
  // Quote assets and brands are untouched.
  const brand: CopycatTarget = { kind: "okpad-brand", name: "OKPad", symbol: "OKPAD" };
  assert.deepEqual(withLaunchOrder([brand], []), [brand]);
});

test("quote assets and well-known coins still flag an existing token regardless of launch order", () => {
  const usdc: CopycatTarget = { kind: "quote-asset", name: "USD Coin", symbol: "USDC" };
  const matches = findCopycatMatches({ name: "USD Coin", symbol: "USDC", address: ORIGINAL.address }, [ORIGINAL, usdc]);
  assert.ok(matches.some((m) => m.kind === "quote-asset"));
});

test("the token directory returns launch order", () => {
  const source = readFileSync(new URL("../../app/api/token-directory/route.ts", import.meta.url), "utf8");
  assert.match(source, /launchIndex: i/);
  assert.match(source, /createdAt: t\.createdAt/);
  assert.match(source, /factory: t\.factory/);
});
