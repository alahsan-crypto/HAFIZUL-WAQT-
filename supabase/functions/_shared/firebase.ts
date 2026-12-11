import { isDeadFcmToken } from "./deviceRouting.js";
// FCM HTTP v1 sender. Configure FCM_SERVICE_ACCOUNT_JSON as a Supabase secret;
// never put a Firebase private key in the repository or APK.
let cached: { token: string; exp: number } | null = null;
const b64 = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const json = (v: unknown) => b64(JSON.stringify(v));

async function accessToken(account: any) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp > now + 60) return cached.token;
  const header = json({ alg: "RS256", typ: "JWT" });
  const claim = json({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: account.token_uri, iat: now, exp: now + 3600 });
  const keyText = String(account.private_key || "").replace(/\\n/g, "\n");
  const der = Uint8Array.from(atob(keyText.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claim}`));
  const jwt = `${header}.${claim}.${b64(String.fromCharCode(...new Uint8Array(sig)))}`;
  const res = await fetch(account.token_uri, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(jwt)}` });
  if (!res.ok) throw new Error(`FCM OAuth failed: ${res.status}`);
  const body = await res.json();
  cached = { token: body.access_token, exp: now + Number(body.expires_in || 3600) };
  return cached.token;
}

export function firebaseConfigured() { return Boolean(Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")); }

/** Health probe for the Central Engine: a fresh FCM OAuth token request, timed. The token is never returned. */
export async function probeFcm(): Promise<{ ok: boolean; ms: number; error?: string }> {
  const t0 = performance.now();
  try {
    const account = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT_JSON") || "{}");
    cached = null;
    await accessToken(account);
    return { ok: true, ms: performance.now() - t0 };
  } catch (e) {
    return { ok: false, ms: performance.now() - t0, error: String((e as Error)?.message || e).slice(0, 200) };
  }
}

export async function sendFcm(tokens: string[], data: Record<string, string>, ttlSeconds = 1800) {
  if (!tokens.length || !firebaseConfigured()) return { sent: 0, failed: 0, configured: false, invalid: [] as string[] };
  const account = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")!);
  const token = await accessToken(account);
  let sent = 0, failed = 0;
  const invalid: string[] = [];
  // All devices in parallel; one quick retry with backoff on 429/5xx (FCM's own advice), dead tokens reported.
  await Promise.all(tokens.map(async (deviceToken) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: { token: deviceToken, data, android: { priority: "HIGH", ttl: `${ttlSeconds}s` } } }),
      }).catch(() => null);
      if (res?.ok) { sent++; return; }
      const status = res?.status || 0;
      const body = res ? await res.text().catch(() => "") : "";
      if (isDeadFcmToken(status, body)) { invalid.push(deviceToken); failed++; return; }
      if (attempt === 0 && (status === 0 || status === 429 || status >= 500)) { await new Promise((r) => setTimeout(r, 400)); continue; }
      failed++; return;
    }
  }));
  return { sent, failed, configured: true, invalid };
}
