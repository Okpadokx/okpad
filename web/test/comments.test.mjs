import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { privateKeyToAccount } from "viem/accounts";

// Transpile web/lib/comments.ts in-place to a temp .mjs module so this test runs
// cleanly on both Node 20 (CI) and Node 24 without requiring extra loaders.
const webRoot = path.resolve(import.meta.dirname, "..");
const srcPath = path.join(webRoot, "lib/comments.ts");
const src = fs.readFileSync(srcPath, "utf8");
const transpiled = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tmpModPath = path.join(webRoot, "test/.comments-compiled.mjs");
fs.writeFileSync(tmpModPath, transpiled);

const commentsMod = await import(`${pathToFileURL(tmpModPath).href}?t=${Date.now()}`);
fs.unlinkSync(tmpModPath);

const {
  COMMENTS_DOMAIN,
  MAX_COMMENT_LENGTH,
  RATE_LIMIT_COOLDOWN_MS,
  RATE_LIMIT_HOURLY_MAX,
  REPLAY_WINDOW_MS,
  buildCommentSignMessage,
  createInMemoryCommentStore,
  sanitizeCommentBody,
  verifyAndStoreComment,
} = commentsMod;

const TOKEN = "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529";
const alice = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const bob = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

async function signSubmission(account, overrides = {}) {
  const now = overrides.timestamp ?? Date.now();
  const nonce = overrides.nonce ?? `nonce_${Math.random().toString(36).slice(2, 12)}`;
  const tokenAddress = overrides.tokenAddress ?? TOKEN;
  const author = overrides.author ?? account.address;
  const body = overrides.body ?? "Bullish on locked V3 LP and zero mint authority.";

  const message = buildCommentSignMessage({
    tokenAddress,
    author: account.address,
    body: overrides.signedBody ?? body,
    timestamp: overrides.signedTimestamp ?? now,
    nonce: overrides.signedNonce ?? nonce,
  });
  const signature = await account.signMessage({ message });

  return {
    tokenAddress,
    author,
    body,
    timestamp: now,
    nonce,
    signature,
  };
}

test("valid EIP-191 signed comment passes verification and is returned newest-first", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;

  const sub1 = await signSubmission(alice, { timestamp: t0, nonce: "nonce_first_001", body: "First thesis" });
  const c1 = await verifyAndStoreComment(sub1, { store, nowMs: t0 });
  assert.equal(c1.author, alice.address);
  assert.equal(c1.tokenAddress.toLowerCase(), TOKEN.toLowerCase());
  assert.equal(c1.body, "First thesis");
  assert.ok(buildCommentSignMessage(sub1).includes(`Domain: ${COMMENTS_DOMAIN}`));

  const t1 = t0 + RATE_LIMIT_COOLDOWN_MS + 1000;
  const sub2 = await signSubmission(alice, { timestamp: t1, nonce: "nonce_second_002", body: "Second thesis" });
  await verifyAndStoreComment(sub2, { store, nowMs: t1 });

  const list = await store.list(TOKEN);
  assert.equal(list.length, 2);
  assert.equal(list[0].body, "Second thesis");
  assert.equal(list[1].body, "First thesis");
});

test("tampered body fails EIP-191 signature verification", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;
  const sub = await signSubmission(alice, {
    timestamp: t0,
    nonce: "nonce_tamper_001",
    signedBody: "Original thesis",
    body: "Tampered thesis",
  });

  await assert.rejects(
    () => verifyAndStoreComment(sub, { store, nowMs: t0 }),
    (err) => err.status === 401 && /Invalid wallet signature/i.test(err.message),
  );
  assert.equal((await store.list(TOKEN)).length, 0);
});

test("wrong signer (claiming another author) fails verification and does not consume victim rate limit", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;

  // Bob signs a message, then submits it claiming author = Alice
  const forged = await signSubmission(bob, {
    timestamp: t0,
    nonce: "nonce_forged_001",
    author: alice.address,
  });

  await assert.rejects(
    () => verifyAndStoreComment(forged, { store, nowMs: t0 }),
    (err) => err.status === 401 && /Invalid wallet signature/i.test(err.message),
  );

  // Alice can still post immediately with the same nonce — attacker could not grief her rate limit or nonce
  const legit = await signSubmission(alice, {
    timestamp: t0,
    nonce: "nonce_forged_001",
    body: "Alice's real post",
  });
  const saved = await verifyAndStoreComment(legit, { store, nowMs: t0 });
  assert.equal(saved.author, alice.address);
});

test("expired timestamp (>5 min old or >5 min in future) is rejected", async () => {
  const store = createInMemoryCommentStore();
  const now = 1_767_000_000_000;

  const oldSub = await signSubmission(alice, {
    timestamp: now - REPLAY_WINDOW_MS - 1,
    nonce: "nonce_expired_01",
  });
  await assert.rejects(
    () => verifyAndStoreComment(oldSub, { store, nowMs: now }),
    (err) => err.status === 400 && /expired/i.test(err.message),
  );

  const futureSub = await signSubmission(alice, {
    timestamp: now + REPLAY_WINDOW_MS + 1,
    nonce: "nonce_future_001",
  });
  await assert.rejects(
    () => verifyAndStoreComment(futureSub, { store, nowMs: now }),
    (err) => err.status === 400 && /expired/i.test(err.message),
  );
});

test("replaying the same nonce within the replay window is rejected (409)", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;

  const sub = await signSubmission(alice, {
    timestamp: t0,
    nonce: "nonce_replay_001",
    body: "One-time signed thesis",
  });
  await verifyAndStoreComment(sub, { store, nowMs: t0 });

  // Replay after cooldown has elapsed, still within 5-minute window
  await assert.rejects(
    () => verifyAndStoreComment(sub, { store, nowMs: t0 + RATE_LIMIT_COOLDOWN_MS + 1000 }),
    (err) => err.status === 409 && /Replay detected/i.test(err.message),
  );
});

test("oversized (>500 chars) and control-char/empty bodies are rejected", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;

  const oversized = "a".repeat(MAX_COMMENT_LENGTH + 1);
  assert.throws(() => sanitizeCommentBody(oversized), /cannot exceed 500/i);
  assert.throws(() => sanitizeCommentBody("   \u0000\u0007\u202E  "), /cannot be empty/i);

  // Control characters stripped cleanly while preserving valid text
  assert.equal(sanitizeCommentBody("  hello\u0000\u202E world\r\nline2  "), "hello world\nline2");

  // Direct submission with >500 chars fails validation
  await assert.rejects(
    () =>
      verifyAndStoreComment(
        {
          tokenAddress: TOKEN,
          author: alice.address,
          body: oversized,
          timestamp: t0,
          nonce: "nonce_big_000001",
          signature: `0x${"11".repeat(65)}`,
        },
        { store, nowMs: t0 },
      ),
    (err) => err.status === 400 && /cannot exceed 500/i.test(err.message),
  );
});

test("per-wallet rate limits enforce 15s cooldown and 20/hour cap", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;

  // Post 1 succeeds
  const sub1 = await signSubmission(alice, { timestamp: t0, nonce: "nonce_rl_0000001" });
  await verifyAndStoreComment(sub1, { store, nowMs: t0 });

  // Post 2 within 15s triggers 429 cooldown
  const sub2 = await signSubmission(alice, { timestamp: t0 + 5000, nonce: "nonce_rl_0000002" });
  await assert.rejects(
    () => verifyAndStoreComment(sub2, { store, nowMs: t0 + 5000 }),
    (err) => err.status === 429 && /wait/i.test(err.message),
  );

  // Fill up to RATE_LIMIT_HOURLY_MAX (20) spaced 20s apart
  for (let i = 1; i < RATE_LIMIT_HOURLY_MAX; i++) {
    const ti = t0 + i * 20_000;
    const sub = await signSubmission(alice, { timestamp: ti, nonce: `nonce_hr_${String(i).padStart(4, "0")}` });
    await verifyAndStoreComment(sub, { store, nowMs: ti });
  }

  // 21st post within the same hour triggers 429 hourly cap
  const t21 = t0 + RATE_LIMIT_HOURLY_MAX * 20_000;
  const sub21 = await signSubmission(alice, { timestamp: t21, nonce: "nonce_hr_overflow" });
  await assert.rejects(
    () => verifyAndStoreComment(sub21, { store, nowMs: t21 }),
    (err) => err.status === 429 && /maximum 20 comments per hour/i.test(err.message),
  );
});

test("concurrent identical signed POSTs allow only 1 through (atomic nonce replay guard)", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;
  const sub = await signSubmission(alice, { timestamp: t0, nonce: "nonce_race_001", body: "Race test thesis" });

  const results = await Promise.allSettled([
    verifyAndStoreComment(sub, { store, nowMs: t0 }),
    verifyAndStoreComment(sub, { store, nowMs: t0 }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason.message, /Replay detected/);
  assert.equal((await store.list(TOKEN)).length, 1);
});

test("concurrent distinct-nonce POSTs within cooldown allow only 1 through (atomic rate-limit guard)", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;
  const subA = await signSubmission(bob, { timestamp: t0, nonce: "nonce_rl_race_a", body: "Thesis A" });
  const subB = await signSubmission(bob, { timestamp: t0, nonce: "nonce_rl_race_b", body: "Thesis B" });

  const results = await Promise.allSettled([
    verifyAndStoreComment(subA, { store, nowMs: t0 }),
    verifyAndStoreComment(subB, { store, nowMs: t0 }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason.message, /Rate limit/);
});

test("rejects zero tokenAddress", async () => {
  const store = createInMemoryCommentStore();
  const t0 = 1_767_000_000_000;
  await assert.rejects(
    verifyAndStoreComment(
      {
        tokenAddress: "0x0000000000000000000000000000000000000000",
        author: alice.address,
        body: "Zero address test",
        timestamp: t0,
        nonce: "nonce_zero_001",
        signature: "0x" + "11".repeat(65),
      },
      { store, nowMs: t0 },
    ),
    /Invalid token address/,
  );
});
