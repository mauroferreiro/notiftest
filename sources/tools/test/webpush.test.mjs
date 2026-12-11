// Checks site/webpush.js (WebCrypto) against an independent receiver written with node:crypto.
// Run: node --test sources/tools/test/webpush.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import * as wp from "../../site/webpush.js";

const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));

// What a browser's push service client does with an aes128gcm body (RFC 8291 section 3.4).
function decrypt(body, uaEcdh, auth) {
  body = Buffer.from(body);
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const uaPublic = uaEcdh.getPublicKey();
  const prk = hkdf(auth, uaEcdh.computeSecret(asPublic), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
  assert.equal(plain[plain.length - 1], 2, "last record delimiter");
  return plain.subarray(0, plain.length - 1).toString("utf8");
}

const receiver = () => {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, p256dh: wp.b64u.enc(ecdh.getPublicKey()), authB64: wp.b64u.enc(auth) };
};

test("payload encrypted in the browser decrypts with an independent receiver", async () => {
  const r = receiver();
  for (const text of ["hi", JSON.stringify({ title: "Título ñ ✓", body: "x".repeat(3000) })]) {
    const body = await wp.encryptPayload(text, r.p256dh, r.authB64);
    assert.equal(decrypt(body, r.ecdh, r.auth), text);
  }
});

test("payload over one record is rejected", async () => {
  const r = receiver();
  await assert.rejects(wp.encryptPayload("x".repeat(4080), r.p256dh, r.authB64), /too large/);
  await wp.encryptPayload("x".repeat(4079), r.p256dh, r.authB64);
});

test("VAPID header carries a valid ES256 JWT for the endpoint origin and the matching public key", async () => {
  const { privateJwk } = await wp.generateVapidKeys();
  const publicKey = wp.publicKeyFromJwk(privateJwk);
  const signingKey = await wp.importSigningKey(privateJwk);
  const header = await wp.vapidHeader("https://updates.push.services.mozilla.com/wpush/v2/abc", signingKey, publicKey, "mailto:a@example.com");
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.equal(k, publicKey);
  const [h, c, s] = t.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(Buffer.from(c, "base64url"));
  assert.equal(claims.aud, "https://updates.push.services.mozilla.com");
  assert.equal(claims.sub, "mailto:a@example.com");
  assert.ok(claims.exp > Date.now() / 1000);
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: privateJwk.x, y: privateJwk.y }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});

test("the imported signing key cannot be exported", async () => {
  const { privateJwk } = await wp.generateVapidKeys();
  const key = await wp.importSigningKey(privateJwk);
  assert.equal(key.extractable, false);
  await assert.rejects(crypto.subtle.exportKey("jwk", key));
});

test("sendPush posts the encrypted body with the VAPID headers", async () => {
  const r = receiver();
  const { privateJwk } = await wp.generateVapidKeys();
  const vapid = { signingKey: await wp.importSigningKey(privateJwk), publicKey: wp.publicKeyFromJwk(privateJwk) };
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response("", { status: 201 }); };
  try {
    const sub = { endpoint: "https://push.example/wpush/v2/xyz", keys: { p256dh: r.p256dh, auth: r.authB64 } };
    const res = await wp.sendPush(sub, "hello", vapid, { ttl: 3600 });
    assert.equal(res.status, 201);
    assert.equal(seen.url, sub.endpoint);
    assert.equal(seen.init.method, "POST");
    assert.equal(seen.init.headers.TTL, "3600");
    assert.equal(seen.init.headers["Content-Encoding"], "aes128gcm");
    assert.match(seen.init.headers.Authorization, /^vapid t=/);
    assert.equal(decrypt(seen.init.body, r.ecdh, r.auth), "hello");
  } finally { globalThis.fetch = realFetch; }
});

test("pairing code round trip and rejection of bad codes", async () => {
  const { privateJwk } = await wp.generateVapidKeys();
  const r = receiver();
  const sub = { endpoint: "https://push.example/a", keys: { p256dh: r.p256dh, auth: r.authB64 } };
  const code = wp.encodePairing({ privateJwk, subs: { root: sub, ff: sub } });
  const back = wp.decodePairing(`  ${code}\n`);
  assert.equal(back.publicKey, wp.publicKeyFromJwk(privateJwk));
  assert.deepEqual(back.subs.root, sub);
  assert.throws(() => wp.decodePairing("hello"), /not a notiftest pairing code/);
  assert.throws(() => wp.decodePairing(code.slice(0, 40)), /damaged|no valid/);
  const noFf = wp.encodePairing({ privateJwk, subs: { root: sub } });
  assert.throws(() => wp.decodePairing(noFf), /"ff" subscription/);
  const http = wp.encodePairing({ privateJwk, subs: { root: sub, ff: { ...sub, endpoint: "http://insecure.example/a" } } });
  assert.throws(() => wp.decodePairing(http), /"ff" subscription/);
});
