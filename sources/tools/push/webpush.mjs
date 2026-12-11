// Minimal Web Push sender with no dependencies: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291).
import crypto from "node:crypto";

const b64u = buf => Buffer.from(buf).toString("base64url");
const fromB64u = str => Buffer.from(str, "base64url");

export function generateVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicKey = b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]));
  return { publicKey, privateJwk: jwk };
}

export function vapidHeader(endpoint, vapid, subject) {
  const key = crypto.createPrivateKey({ key: vapid.privateJwk, format: "jwk" });
  const enc = o => b64u(JSON.stringify(o));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject });
  const sig = crypto.sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${vapid.publicKey}`;
}

// Returns the aes128gcm body: salt(16) | rs(4) | idlen(1) | sender public key(65) | ciphertext.
export function encrypt(payload, p256dh, auth) {
  if (!p256dh || !auth) throw new Error("subscription has no keys (p256dh and auth)");
  // One record of 4096 bytes: 16 tag + 1 delimiter leave 4079 bytes for the payload.
  if (Buffer.byteLength(payload) > 4096 - 17) throw new Error("payload too large for one push record (max 4079 bytes)");
  const uaPublic = fromB64u(p256dh);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));

  const prk = hkdf(fromB64u(auth), secret,
    Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, prk, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), // 0x02 = last record
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

export async function sendPush(subscription, payload, vapid, { ttl = 60, urgency = "normal", subject = "mailto:notiftest@example.com" } = {}) {
  // Node's fetch sometimes fails on the network (seen as a bare "fetch failed"), so retry and report the cause.
  const body = encrypt(payload, subscription.keys?.p256dh, subscription.keys?.auth); // bad input fails here, not retried
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(subscription.endpoint, {
        method: "POST",
        headers: {
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(ttl),
          Urgency: urgency,
          Authorization: vapidHeader(subscription.endpoint, vapid, subject),
        },
        body,
      });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      lastError = e;
      console.error(`Push attempt ${attempt} failed: ${e.message} (${e.cause?.code ?? e.cause?.message ?? "no cause"})`);
      if (attempt < 3) await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
  throw new Error(`could not reach the push service: ${lastError.cause?.code ?? lastError.message}`);
}
