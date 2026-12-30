import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import dns from "node:dns";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo, LookupFunction } from "node:net";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import {
  createPinnedLookup,
  fetchImageContentHash,
  isBlockedIp,
  pickPinnedAddress,
  pinnedHttpsGet,
} from "../imageHash.ts";

const TINY_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function callLookup(fn: LookupFunction, host: string, options: object): Promise<{ address: unknown; family?: number }> {
  return new Promise((resolve, reject) => {
    (fn as unknown as (h: string, o: object, cb: (e: Error | null, a: unknown, f?: number) => void) => void)(host, options, (e, a, f) =>
      e ? reject(e) : resolve({ address: a, family: f }),
    );
  });
}

test("pinned lookup returns only the validated address and never asks DNS", async () => {
  const original = dns.lookup;
  let dnsCalls = 0;
  (dns as unknown as { lookup: unknown }).lookup = () => {
    dnsCalls++;
  };
  try {
    const lookup = createPinnedLookup({ address: "93.184.216.34", family: 4 });
    // A rebinding resolver would answer 127.0.0.1 here; the pinned hook must ignore the hostname.
    assert.deepEqual(await callLookup(lookup, "rebind.example", {}), { address: "93.184.216.34", family: 4 });
    assert.deepEqual(await callLookup(lookup, "rebind.example", { all: true }), {
      address: [{ address: "93.184.216.34", family: 4 }],
      family: undefined,
    });
    assert.equal(dnsCalls, 0);
  } finally {
    (dns as unknown as { lookup: unknown }).lookup = original;
  }
});

test("pickPinnedAddress returns a validated public address and refuses blocked ones", () => {
  assert.deepEqual(pickPinnedAddress([{ address: "93.184.216.34" }]), { address: "93.184.216.34", family: 4 });
  assert.deepEqual(pickPinnedAddress([{ address: "2606:2800:220:1:248:1893:25c8:1946" }]), {
    address: "2606:2800:220:1:248:1893:25c8:1946",
    family: 6,
  });
  assert.equal(pickPinnedAddress([{ address: "127.0.0.1" }]), null);
  assert.equal(pickPinnedAddress([{ address: "::ffff:127.0.0.1" }]), null);
  assert.equal(pickPinnedAddress([]), null);
});

test("blocks IPv4-mapped, translated, compatible, NAT64 and 6to4 forms of private addresses", () => {
  for (const ip of [
    "0:0:0:0:0:ffff:7f00:1",
    "0:0:0:0:0:ffff:127.0.0.1",
    "::ffff:0:7f00:1",
    "::127.0.0.1",
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "2002:c0a8:1::1",
    "fec0::1",
    "fd12::1",
    "fe80::1%eth0",
  ]) {
    assert.equal(isBlockedIp(ip), true, "should block " + ip);
  }
  assert.equal(isBlockedIp("64:ff9b::5db8:d822"), false);
  assert.equal(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946"), false);
});

// Local HTTPS server with a certificate for pinned.test.
const dir = mkdtempSync(join(tmpdir(), "imagehash-pin-"));
execFileSync("openssl", [
  "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"),
  "-days", "2", "-subj", "/CN=pinned.test", "-addext", "subjectAltName=DNS:pinned.test",
], { stdio: "ignore" });
const cert = readFileSync(join(dir, "cert.pem"));
const seen: { sni: string | undefined; host: string | undefined }[] = [];
const server = https.createServer(
  {
    key: readFileSync(join(dir, "key.pem")),
    cert,
    SNICallback: (servername, cb) => {
      seen.push({ sni: servername, host: undefined });
      cb(null, undefined);
    },
  },
  (req, res) => {
    if (seen.length) seen[seen.length - 1]!.host = req.headers.host;
    if (req.url === "/gzip") {
      res.writeHead(200, { "content-type": "image/png", "content-encoding": "gzip" });
      res.end(gzipSync(TINY_PNG));
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "https://127.0.0.1/logo.png" });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "image/png" });
    res.end(TINY_PNG);
  },
);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const port = (server.address() as AddressInfo).port;

test("pinned transport connects to the pinned IP while sending the URL hostname as SNI and Host", async () => {
  const res = await pinnedHttpsGet(new URL("https://pinned.test/logo.png"), { address: "127.0.0.1", family: 4 }, { port, ca: cert });
  assert.equal(res.status, 200);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), new Uint8Array(TINY_PNG));
  assert.equal(seen.at(-1)?.sni, "pinned.test");
  assert.match(seen.at(-1)?.host ?? "", /^pinned\.test(:\d+)?$/);
});

test("pinned transport keeps TLS hostname verification", async () => {
  // Certificate is for pinned.test, so a different hostname on the same pinned IP must fail.
  await assert.rejects(
    pinnedHttpsGet(new URL("https://other.test/logo.png"), { address: "127.0.0.1", family: 4 }, { port, ca: cert }),
    (err: NodeJS.ErrnoException) => err.code === "ERR_TLS_CERT_ALTNAME_INVALID",
  );
  // Without the test CA the self-signed certificate is rejected (default trust store).
  await assert.rejects(
    pinnedHttpsGet(new URL("https://pinned.test/logo.png"), { address: "127.0.0.1", family: 4 }, { port }),
    (err: NodeJS.ErrnoException) => /SELF_SIGNED/.test(err.code ?? ""),
  );
});

test("pinned transport returns redirects without following them", async () => {
  const res = await pinnedHttpsGet(new URL("https://pinned.test/redirect"), { address: "127.0.0.1", family: 4 }, { port, ca: cert });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://127.0.0.1/logo.png");
});

test("redirect to a loopback literal is rejected before any request", async () => {
  let calls = 0;
  const hash = await fetchImageContentHash("https://cdn.example/start.png", {
    lookupFn: async () => [{ address: "93.184.216.34" }],
    fetchFn: async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/logo.png" } });
    },
    skipCache: true,
  });
  assert.equal(hash, null);
  assert.equal(calls, 1);
});

test("pinned transport decodes gzip bodies so the hash is of the image bytes", async () => {
  const res = await pinnedHttpsGet(new URL("https://pinned.test/gzip"), { address: "127.0.0.1", family: 4 }, { port, ca: cert });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-encoding"), null);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual(bytes, new Uint8Array(TINY_PNG));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), createHash("sha256").update(TINY_PNG).digest("hex"));
});

test.after(() => server.close());
