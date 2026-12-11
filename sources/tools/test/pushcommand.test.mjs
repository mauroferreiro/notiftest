// Checks site/pushcommand.js: the command it builds, run in this platform's shell, posts the exact body and headers.
// Run: node --test sources/tools/test/pushcommand.test.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import test from "node:test";
import { promisify } from "node:util";
import { buildCommand } from "../../site/pushcommand.js";

const AUTH = "vapid t=aaa.bbb.ccc, k=BPublicKey";
// Every byte value, so escaping problems show up.
const BODY = Uint8Array.from({ length: 256 }, (_, i) => i);

// A fake push service: keeps what it receives and answers 201 like autopush.
async function pushService() {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => { received.push({ headers: req.headers, body: Buffer.concat(chunks) }); res.statusCode = 201; res.end(); });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { received, endpoint: `http://127.0.0.1:${server.address().port}/wpush/v1/abc`, close: () => server.close() };
}

const win = process.platform === "win32";
const runInShell = cmd => promisify(execFile)(win ? "powershell.exe" : "sh", win ? ["-NoProfile", "-Command", cmd] : ["-c", cmd], { timeout: 30000 });

test("the command posts the exact body with the VAPID header", async () => {
  const service = await pushService();
  try {
    const cmd = buildCommand({ endpoint: service.endpoint, authorization: AUTH, body: BODY, platform: win ? "Win32" : "Linux" });
    const { stdout } = await runInShell(cmd);
    assert.match(stdout, /^HTTP\/1\.1 201/);
    const [r] = service.received;
    assert.deepEqual(r.body, Buffer.from(BODY));
    assert.equal(r.headers.authorization, AUTH);
    assert.equal(r.headers["content-encoding"], "aes128gcm");
    assert.equal(r.headers.ttl, "3600");
  } finally { service.close(); }
});

test("seconds adds a wait before the post, per platform", () => {
  const args = { endpoint: "https://push.example/x", authorization: AUTH, body: BODY, seconds: 5 };
  assert.match(buildCommand({ ...args, platform: "Win32" }), /^Start-Sleep -Seconds 5; /);
  assert.match(buildCommand({ ...args, platform: "MacIntel" }), /^sleep 5; /);
  assert.doesNotMatch(buildCommand({ ...args, seconds: 0, platform: "MacIntel" }), /sleep/);
});

test("Windows uses curl.exe and a temp file, other platforms pipe printf into curl", () => {
  const args = { endpoint: "https://push.example/x", authorization: AUTH, body: BODY };
  const w = buildCommand({ ...args, platform: "Win32" });
  assert.match(w, /curl\.exe/);
  assert.match(w, /WriteAllBytes/);
  const p = buildCommand({ ...args, platform: "Linux x86_64" });
  assert.match(p, /^printf '(\\[0-7]{3})+' \| curl /);
  assert.match(p, /--data-binary @-$/);
});
