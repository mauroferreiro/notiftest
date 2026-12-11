// CLI: node push.mjs init | serve | send [options]. See docs\PUSH.md.
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encrypt, generateVapidKeys, sendPush, vapidHeader } from "./webpush.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const vapidFile = path.join(dir, "vapid.json");
// Subscriptions are per origin (each localhost port is its own origin) and, inside it, per service worker
// registration: "root" (sw.js) and "ff" (ff/sw-empty.js, no click handler).
// File format: { "http://localhost:8000": { "root": <subscription>, "ff": <subscription> } }
const subsFile = path.join(dir, "subscriptions.json");
const DEFAULT_ORIGIN = "http://localhost:8000";
const readSubs = () => {
  try { return JSON.parse(fs.readFileSync(subsFile, "utf8")); } catch { return {}; } // missing or corrupt: start empty
};
const getSub = (origin, target) => Object.hasOwn(readSubs(), origin) ? readSubs()[origin]?.[target === "ff" ? "ff" : "root"] ?? null : null;
function saveSub(origin, target, sub) {
  const all = readSubs();
  all[origin] = { ...all[origin], [target === "ff" ? "ff" : "root"]: sub };
  // Write to a temp file and rename, so a crash never leaves a half-written file.
  const tmp = subsFile + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, subsFile);
}
// Only pages served by this kit (http://localhost:PORT or http://127.0.0.1:PORT) may talk to the push server.
const isLocalOrigin = o => /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(o ?? "");
// Subscriptions come from the browser's push service: https endpoint and both keys are required.
function validSubscription(s) {
  try {
    return new URL(s.endpoint).protocol === "https:" && typeof s.keys?.p256dh === "string" && typeof s.keys?.auth === "string";
  } catch { return false; }
}
const noSubMessage = origin =>
  `No subscription for ${origin}. Open exactly that URL in Firefox and press "Configure" (each port needs its own).`;
const configFile = path.join(dir, "..", "..", "site", "push", "config.json");

// Firefox's notification-helper.exe (Windows): which profile and Firefox install the helper of the calling Firefox
// serves. The page cannot see this, so the push server (on the same machine) reports it. The caller is found from
// the TCP source port of the request (port -> PID -> firefox.exe path); a helper counts as "its own" when it belongs
// to the same install and its profile is in use (parent.lock is held). Cached per source port: /status is polled.
// The cache is per server port, not per caller: each request comes from a new TCP source port, so a per-port cache
// never hit and grew forever. At most one PowerShell run per 15 s (and one at a time).
let helperCache = null;
let helperPending = null;
const samePath = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const profileInUse = profile => {
  try { fs.closeSync(fs.openSync(path.join(profile, "parent.lock"), "r")); return false; } catch (e) { return e.code !== "ENOENT"; }
};
function readHelpers(remotePort, serverPort) {
  if (process.platform !== "win32") return Promise.resolve({ supported: false, helpers: [] });
  if (helperCache && Date.now() - helperCache.at < 15000) return Promise.resolve(helperCache.value);
  if (helperPending) return helperPending;
  const ps = `$o=$null; $c=Get-NetTCPConnection -LocalPort ${Number(remotePort)} -RemotePort ${Number(serverPort)} -ErrorAction SilentlyContinue | Select-Object -First 1; ` +
    "if($c){$o=(Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).Path}; " +
    "$h=@(Get-CimInstance Win32_Process -Filter \"Name='notification-helper.exe'\" | Select-Object ProcessId,CommandLine); " +
    "@{owner=$o;helpers=$h} | ConvertTo-Json -Compress -Depth 3";
  helperPending = new Promise(resolve => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 8000 }, (err, stdout) => {
      let owner = null, all = [];
      try {
        const parsed = JSON.parse(stdout);
        owner = parsed.owner ? path.dirname(parsed.owner) : null;
        all = (Array.isArray(parsed.helpers) ? parsed.helpers : [parsed.helpers]).filter(Boolean).map(p => {
          const m = /--profile\s+(?:"([^"]+)"|(\S+))/.exec(p.CommandLine ?? "");
          const profile = m ? (m[1] ?? m[2]) : null;
          let firefoxDir = null, uaid = false;
          try {
            const compat = fs.readFileSync(path.join(profile, "compatibility.ini"), "utf8");
            firefoxDir = /^LastPlatformDir=(.*)$/m.exec(compat)?.[1]?.trim() ?? null;
            uaid = /user_pref\("dom\.push\.userAgentID",\s*"[^"]+"\)/.test(fs.readFileSync(path.join(profile, "prefs.js"), "utf8"));
          } catch {}
          return { pid: p.ProcessId, profile, profileName: profile ? path.basename(profile) : null, firefoxDir, uaid };
        });
      } catch {}
      // Caller unknown (could not map the connection): show every helper rather than hide the right one.
      const helpers = owner ? all.filter(h => samePath(h.firefoxDir, owner) && h.profile && profileInUse(h.profile)) : all;
      const value = { supported: true, error: err ? err.message : null, firefox: owner, filtered: !!owner, otherHelpers: all.length - helpers.length, helpers };
      helperCache = { at: Date.now(), value };
      helperPending = null;
      resolve(value);
    });
  });
  return helperPending;
}

const [cmd, ...rest] = process.argv.slice(2);

// --force is the only flag without a value; every other option takes the next argument.
const FLAGS = new Set(["force"]);
const opts = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith("--")) continue;
  const name = rest[i].slice(2);
  if (FLAGS.has(name)) opts[name] = true;
  else if (i + 1 >= rest.length || rest[i + 1].startsWith("--")) {
    console.error(`ERROR: Missing value for --${name}.`);
    process.exit(1);
  }
  else opts[name] = rest[++i];
}

function init() {
  if (fs.existsSync(vapidFile) && opts.force === undefined) {
    console.log("vapid.json already exists (use --force to replace it; existing subscriptions then stop working).");
  } else {
    fs.writeFileSync(vapidFile, JSON.stringify(generateVapidKeys(), null, 2));
    console.log("Generated tools/push/vapid.json");
  }
  const { publicKey } = JSON.parse(fs.readFileSync(vapidFile, "utf8"));
  fs.writeFileSync(configFile, JSON.stringify({ publicKey }, null, 2));
  console.log("Wrote site/push/config.json (public key for the page).");
}

const loadVapid = () => {
  if (!fs.existsSync(vapidFile)) throw new Error("No vapid.json. Run: node push.mjs init");
  return JSON.parse(fs.readFileSync(vapidFile, "utf8"));
};
// o: { title, body, url, navigate }.
const payloadOf = o => JSON.stringify({
  title: o.title || "Push test",
  body: o.body || "Sent with push.mjs",
  data: o.url || undefined,         // the service worker opens this on click (openWindow)
  navigate: o.navigate || undefined, // notification option: Firefox opens it without involving the service worker
});

// Shared by the CLI and the server. o: { title, body, url, navigate, ttl, delay }.
async function deliver(subscription, o) {
  const vapid = loadVapid();
  const delay = Number(o.delay ?? 0);
  if (delay > 0) {
    console.log(`Sending in ${delay} s...`);
    await new Promise(r => setTimeout(r, delay * 1000));
  }
  const payload = payloadOf(o);
  const res = await sendPush(subscription, payload, vapid, { ttl: Number(o.ttl ?? 3600) });
  console.log(`Push service answered ${res.status}${res.text ? ": " + res.text : ""}`);
  return res;
}

async function send() {
  let sub;
  if (opts.sub) {
    if (!fs.existsSync(opts.sub)) throw new Error(`No subscription file at ${opts.sub}.`);
    sub = JSON.parse(fs.readFileSync(opts.sub, "utf8"));
  } else {
    const origin = opts.origin ?? DEFAULT_ORIGIN;
    sub = getSub(origin, opts.target);
    if (!sub) throw new Error(noSubMessage(origin));
  }
  const res = await deliver(sub, opts);
  if (res.status < 200 || res.status >= 300) process.exitCode = 1;
}

// Does everything of a push except posting it: what the page's "Copy command" button needs to build a terminal command
// (see site/pushcommand.js). The body is the encrypted aes128gcm body in base64.
function prepare(subscription, o) {
  return {
    endpoint: subscription.endpoint,
    authorization: vapidHeader(subscription.endpoint, loadVapid(), "mailto:notiftest@example.com"),
    body: encrypt(payloadOf(o), subscription.keys?.p256dh, subscription.keys?.auth).toString("base64"),
  };
}

// Local server for the push page: POST /subscribe stores the subscription, POST /send pushes to it, POST /command
// returns the encrypted push without sending it, GET /status.
function serve() {
  const port = Number(opts.port ?? process.env.NOTIFTEST_PUSH_PORT ?? 8001);
  const server = http.createServer(async (req, res) => {
    // The browser adds the Origin header to cross-origin requests: it tells which port's page is calling.
    // Requests without it (curl, the CLI) count as DEFAULT_ORIGIN. Any other site is refused, since this server
    // reads local process info and posts to the endpoints it stores.
    const origin = req.headers.origin ?? DEFAULT_ORIGIN;
    const reply = (code, obj) => {
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
      });
      res.end(JSON.stringify(obj));
    };
    if (!isLocalOrigin(origin)) return reply(403, { error: "origin not allowed" });
    if (req.method === "OPTIONS") return reply(204, {});
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/status") {
        const sub = getSub(origin, "root");
        // "service" lets serve.py tell this server apart from any other program that holds the port.
        return reply(200, { service: "notiftest-push", origin, subscribed: !!sub, endpoint: sub ? new URL(sub.endpoint).host : null, ff: !!getSub(origin, "ff"), helper: await readHelpers(req.socket.remotePort, req.socket.localPort) });
      }
      let raw = "";
      req.setEncoding("utf8"); // chunks can split a multi-byte character
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 64 * 1024) return reply(413, { error: "body too large" });
      }
      const body = raw ? JSON.parse(raw) : {};
      if (req.method === "POST" && url.pathname === "/subscribe") {
        const target = url.searchParams.get("target") ?? "root"; // body is the subscription itself
        if (!validSubscription(body)) return reply(400, { error: "not a valid subscription (https endpoint and keys needed)" });
        saveSub(origin, target, body);
        console.log(`Stored ${target} subscription for ${origin}.`);
        return reply(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/send") {
        const sub = getSub(origin, body.target);
        if (!sub) return reply(409, { error: noSubMessage(origin) });
        const r = await deliver(sub, body);
        return reply(200, { status: r.status, text: r.text });
      }
      if (req.method === "POST" && url.pathname === "/command") {
        const sub = getSub(origin, body.target);
        if (!sub) return reply(409, { error: noSubMessage(origin) });
        return reply(200, prepare(sub, body));
      }
      reply(404, { error: "not found" });
    } catch (e) {
      console.error("ERROR: " + e.message);
      reply(500, { error: e.message });
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`Push server on http://localhost:${port}/ (Ctrl+C to stop)`));
}

const usage = `Usage:
  node push.mjs init [--force]
  node push.mjs serve [--port 8001]   (default: NOTIFTEST_PUSH_PORT or 8001)
  node push.mjs send [--title T] [--body B] [--url U] [--navigate U] [--ttl S] [--delay S] [--target root|ff] [--origin http://localhost:8000] [--sub FILE]`;

try {
  if (cmd === "init") init();
  else if (cmd === "serve") serve();
  else if (cmd === "send") await send();
  else console.log(usage);
} catch (e) {
  console.error("ERROR: " + e.message);
  process.exitCode = 1;
}
