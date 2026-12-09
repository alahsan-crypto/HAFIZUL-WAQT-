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
  // 2) Any other TURN server (coturn, Twilio, Metered...) with fixed credentials.
  const urls = (Deno.env.get("TURN_URLS") || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (urls.length && Deno.env.get("TURN_USERNAME") && Deno.env.get("TURN_CREDENTIAL")) {
    return { iceServers: [...STUN, { urls, username: Deno.env.get("TURN_USERNAME"), credential: Deno.env.get("TURN_CREDENTIAL") }], turn: true, provider: "static" };
  }
  // 3) STUN only: calls work on most Wi-Fi, may fail between some mobile networks.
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
