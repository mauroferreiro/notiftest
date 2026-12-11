// Builds the terminal command behind the "Copy command" buttons. The page (or the push server) has already encrypted
// the push and signed the VAPID header, so the command only POSTs the result to the push service: it needs no node,
// no repo and runs from any folder. The body travels inside the command and the VAPID token expires (12 h).
//
// Windows gets PowerShell: the body is written to a temp file and sent with curl.exe (the plain `curl` of PowerShell
// 5.1 is an alias of Invoke-WebRequest). Everything else gets a POSIX shell: printf with octal escapes (which every
// sh understands) piped into curl.
//
// endpoint: the subscription endpoint. authorization: the VAPID header value. body: the aes128gcm body (Uint8Array).
// seconds: wait before sending. platform: navigator.platform. Both branches of the project share this file.
export function buildCommand({ endpoint, authorization, body, ttl = 3600, seconds = 0, platform = "" }) {
  const headers = `-H "Authorization: ${authorization}" -H "Content-Encoding: aes128gcm" -H "TTL: ${ttl}"`;
  if (platform.startsWith("Win")) {
    let bin = "";
    for (const b of body) bin += String.fromCharCode(b);
    return (seconds > 0 ? `Start-Sleep -Seconds ${seconds}; ` : "") +
      `$f = Join-Path $env:TEMP "notiftest-push.bin"; [IO.File]::WriteAllBytes($f, [Convert]::FromBase64String("${btoa(bin)}")); ` +
      `curl.exe -sS -i -X POST "${endpoint}" ${headers} --data-binary "@$f"`;
  }
  const octal = Array.from(body, b => "\\" + b.toString(8).padStart(3, "0")).join("");
  return (seconds > 0 ? `sleep ${seconds}; ` : "") +
    `printf '${octal}' | curl -sS -i -X POST "${endpoint}" ${headers} --data-binary @-`;
}
