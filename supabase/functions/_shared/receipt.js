// Push delivery receipts: every Web Push carries { url, j, s } where s = HMAC-SHA256(job id).
// The service worker posts it back when the phone actually shows the notification, so the
// Notification Center can say "reached the phone" instead of only "sent to the push service".
const enc = new TextEncoder();

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`receipt:${text}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Receipt block for one job's push payload (null when no secret or no job id). */
export async function makeReceipt(jobId, secret, url) {
  if (!jobId || !secret || !url) return null;
  return { url, j: String(jobId), s: await hmacHex(secret, String(jobId)) };
}

/** Constant-time check of a receipt signature. */
export async function verifyReceipt(jobId, sig, secret) {
  if (!jobId || !sig || !secret) return false;
  const want = await hmacHex(secret, String(jobId));
  const got = String(sig);
  if (want.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
