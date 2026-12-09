// Al Ahsan Messenger helper for signed-in users.
//   { action: "ice" }   -> STUN/TURN servers for voice/video calls (TURN credentials stay on the server).
//   { action: "push" }  -> sends the caller's just-created chat / incoming-call notifications now,
//                          instead of waiting up to 10 seconds for the dispatcher.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { adminClient, corsHeaders, env, json } from "../_shared/server.ts";
import { deliverDueJobs } from "../_shared/delivery.ts";

const STUN = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

/** TURN relays calls between phones that cannot reach each other directly (most mobile networks). */
async function iceServers(userId: string) {
  // 1) Cloudflare Realtime TURN: short-lived credentials generated per request.
  const keyId = Deno.env.get("CLOUDFLARE_TURN_KEY_ID") || "";
  const token = Deno.env.get("CLOUDFLARE_TURN_API_TOKEN") || "";
  if (keyId && token) {
    try {
      const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 6 * 3600, customIdentifier: userId.slice(0, 36) }),
      });
      if (res.ok) {
        const out = await res.json();
        const list = Array.isArray(out?.iceServers) ? out.iceServers : out?.iceServers ? [out.iceServers] : [];
        if (list.length) return { iceServers: [...STUN, ...list], turn: true, provider: "cloudflare" };
      }
      console.error("cloudflare turn", res.status, await res.text().catch(() => ""));
    } catch (e) { console.error("cloudflare turn", String(e)); }
  }
  // 2) Metered / Open Relay (has a free plan; check its current limits and card terms): credentials fetched with the
  //    app's API key, which never leaves the server. METERED_DOMAIN = "<app>.metered.live".
  const mDomain = (Deno.env.get("METERED_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const mKey = Deno.env.get("METERED_API_KEY") || "";
  if (mDomain && mKey && /^[a-z0-9.-]+$/i.test(mDomain)) {
    try {
      const r = await fetch(`https://${mDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(mKey)}`);
      if (r.ok) {
        const list = await r.json();
        if (Array.isArray(list) && list.some((s: any) => String(s?.urls || "").includes("turn"))) return { iceServers: [...STUN, ...list], turn: true, provider: "metered" };
      } else console.warn("metered turn", r.status);
    } catch (e) { console.warn("metered turn", String(e)); }
  }
  // 3) Self-hosted coturn with "use-auth-secret" (infra/coturn): short-lived credentials per user,
  //    username = "<expiry>:<user>", password = base64(HMAC-SHA1(TURN_SECRET, username)).
  const tSecret = Deno.env.get("TURN_SECRET") || "";
  const tUrls = (Deno.env.get("TURN_URLS") || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (tSecret && tUrls.length) {
    const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:${userId.slice(0, 8)}`;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(tSecret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(username)));
    const credential = btoa(String.fromCharCode(...sig));
    return { iceServers: [...STUN, { urls: tUrls, username, credential }], turn: true, provider: "coturn" };
  }
  // 4) Any other TURN server (ExpressTURN, Twilio...) with fixed credentials.
  const urls = (Deno.env.get("TURN_URLS") || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (urls.length && Deno.env.get("TURN_USERNAME") && Deno.env.get("TURN_CREDENTIAL")) {
    return { iceServers: [...STUN, { urls, username: Deno.env.get("TURN_USERNAME"), credential: Deno.env.get("TURN_CREDENTIAL") }], turn: true, provider: "static" };
  }
  // 5) STUN only: direct calls still work on many Wi-Fi networks, but this is NOT a relay.
  return { iceServers: STUN, turn: false, provider: "stun" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const userClient = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.action === "ice") return json(await iceServers(user.id));
    if (body?.action === "push") {
      const result = await deliverDueJobs(adminClient(), { sender: user.id, concurrency: 20 });
      return json({ ok: true, ...result });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error("messenger", String(e));
    return json({ error: "server error" }, 500);
  }
});
