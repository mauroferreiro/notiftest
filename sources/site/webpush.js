// Web Push in the browser (WebCrypto only): VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291), plus the
// pairing code that moves the push key and the subscriptions from the receiving Firefox to the sending browser.
// Same protocol as tools/push/webpush.mjs, but nothing needs a server: the push service accepts cross-origin POSTs.

const subtle = globalThis.crypto.subtle;
const utf8 = new TextEncoder();

export const b64u = {
  enc(buf) {
    let s = "";
    for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
    return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  },
  dec(str) {
    return Uint8Array.from(atob(str.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
  },
};

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const ECDSA = { name: "ECDSA", namedCurve: "P-256" };

// Uncompressed public point (0x04 | x | y) in base64url: the form applicationServerKey and the "k=" of VAPID use.
export const publicKeyFromJwk = jwk => b64u.enc(concat(Uint8Array.of(4), b64u.dec(jwk.x), b64u.dec(jwk.y)));

// The private key comes back as a JWK, since the receiving Firefox has to hand it over in the pairing code.
export async function generateVapidKeys() {
  const pair = await subtle.generateKey(ECDSA, true, ["sign"]);
  return { privateJwk: await subtle.exportKey("jwk", pair.privateKey) };
}

// Non-extractable: once imported, the key can sign but nobody (not even this page's console) can read it back.
export const importSigningKey = jwk => subtle.importKey("jwk", jwk, ECDSA, false, ["sign"]);

export const validSubscription = s => {
  try {
    return new URL(s.endpoint).protocol === "https:" && typeof s.keys?.p256dh === "string" && typeof s.keys?.auth === "string";
  } catch { return false; }
};

// Returns the aes128gcm body: salt(16) | rs(4) | idlen(1) | sender public key(65) | ciphertext.
export async function encryptPayload(text, p256dh, auth) {
  if (!p256dh || !auth) throw new Error("subscription has no keys (p256dh and auth)");
  const plain = concat(utf8.encode(text), Uint8Array.of(2)); // 0x02 = last record
  // One record of 4096 bytes: 16 tag + 1 delimiter leave 4079 bytes for the payload.
  if (plain.length > 4096 - 16) throw new Error("payload too large for one push record (max 4079 bytes)");
  const uaPublic = b64u.dec(p256dh);
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const asKeys = await subtle.generateKey(ecdh, false, ["deriveBits"]);
  const asPublic = new Uint8Array(await subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await subtle.importKey("raw", uaPublic, ecdh, false, []);
  const secret = await subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256);
  const hkdf = async (salt, ikm, info, bytes) => {
    const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
  };
  const prk = await hkdf(b64u.dec(auth), new Uint8Array(secret),
    concat(utf8.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, prk, utf8.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, prk, utf8.encode("Content-Encoding: nonce\0"), 12);
  const aes = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, plain)); // ciphertext | tag
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, body);
}

export async function vapidHeader(endpoint, signingKey, publicKey, subject) {
  const enc = o => b64u.enc(utf8.encode(JSON.stringify(o)));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject });
  // WebCrypto's ECDSA signature is already the raw r|s form JWT wants.
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, utf8.encode(unsigned));
  return `vapid t=${unsigned}.${b64u.enc(sig)}, k=${publicKey}`;
}

// vapid: { signingKey, publicKey }. Resolves to { status, text } like the Node sender.
export async function sendPush(subscription, payload, vapid, { ttl = 60, urgency = "normal", subject = "mailto:notiftest@example.com" } = {}) {
  const body = await encryptPayload(payload, subscription.keys?.p256dh, subscription.keys?.auth);
  let res;
  try {
    res = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(ttl),
        Urgency: urgency,
        Authorization: await vapidHeader(subscription.endpoint, vapid.signingKey, vapid.publicKey, subject),
      },
      body,
    });
  } catch (e) {
    throw new Error(`could not reach the push service (${e.message})`);
  }
  return { status: res.status, text: await res.text() };
}

// Pairing code: "notiftest1." + base64url(JSON { k: private VAPID key (JWK), subs: { root, ff } }).
const PAIRING_PREFIX = "notiftest1.";

export const encodePairing = ({ privateJwk, subs }) =>
  PAIRING_PREFIX + b64u.enc(utf8.encode(JSON.stringify({ k: privateJwk, subs })));

export const isPairingCode = code => String(code ?? "").trim().startsWith(PAIRING_PREFIX);

// Throws a readable error when the code is not one of ours, damaged, or incomplete.
export function decodePairing(code) {
  const text = String(code ?? "").trim();
  if (!isPairingCode(text)) throw new Error("this is not a notiftest pairing code");
  let data;
  try { data = JSON.parse(new TextDecoder().decode(b64u.dec(text.slice(PAIRING_PREFIX.length)))); }
  catch { throw new Error("the pairing code is damaged, copy it again"); }
  const jwk = data?.k;
  if (jwk?.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d || !jwk.x || !jwk.y) throw new Error("the pairing code has no valid push key");
  const subs = {};
  for (const target of ["root", "ff"]) {
    if (!validSubscription(data.subs?.[target] ?? {})) throw new Error(`the pairing code has no valid "${target}" subscription`);
    subs[target] = data.subs[target];
  }
  return { privateJwk: jwk, publicKey: publicKeyFromJwk(jwk), subs };
}
