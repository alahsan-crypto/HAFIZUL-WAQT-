// "Login with Telegram" for AL AHSAN NAMAZ (Telegram's OpenID Connect, authorization code + PKCE).
//   start    {purpose: "login"|"link", client}      → { url }   (link: signed-in user only)
//   complete {code, state, client}                  → signed_in {token_hash} | linked | not_linked {ticket, name}
//   claim    {ticket, client}  (signed in)          → links a pending Telegram login to the signed-in account
//   create   {ticket, client}                       → new account for a Telegram user, then signed_in
//   unlink   (signed in)                            → removes the Telegram login from the account
// The id_token is verified here (JWKS signature, iss, aud, exp, nonce). `client` is a random value the
// browser keeps in sessionStorage: a state or ticket only works in the browser that started it.
// Existing accounts are never merged automatically: a Telegram login reaches an account only after its
// owner linked it while signed in.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { adminClient, corsHeaders, env, json } from "../_shared/server.ts";
import { randomToken, sha256Hex } from "../_shared/telegramApi.ts";
import { planTelegram } from "../_shared/telegramPlan.ts";

const ISSUER = "https://oauth.telegram.org";
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));

async function pkceChallenge(verifier: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const validClient = (c: unknown) => typeof c === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(c);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  const clientId = Deno.env.get("TELEGRAM_LOGIN_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("TELEGRAM_LOGIN_CLIENT_SECRET") || "";
  const siteUrl = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
  const redirectUri = Deno.env.get("TELEGRAM_LOGIN_REDIRECT_URI") || `${siteUrl}/namaz/telegram/callback`;
  const b = await req.json().catch(() => ({}));
  const db = adminClient();

  const currentUser = async () => {
    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return null;
    const uc = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } } });
    const { data } = await uc.auth.getUser();
    return data?.user || null;
  };

  // A magic-link token hash for this user: the browser turns it into a normal Supabase session.
  const sessionFor = async (userId: string) => {
    const { data: u } = await db.auth.admin.getUserById(userId);
    const email = u?.user?.email;
    if (!email) throw new Error("account has no email");
    const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
    if (error) throw error;
    return { status: "signed_in", token_hash: data.properties?.hashed_token, email };
  };

  const linkIdentity = async (userId: string, p: any) => {
    const { data: existing } = await db.from("telegram_login_identities").select("user_id").eq("subject", p.subject).maybeSingle();
    if (existing && existing.user_id !== userId) return { ok: false, error: "এই Telegram অ্যাকাউন্ট অন্য একটি অ্যাকাউন্টের সঙ্গে যুক্ত।" };
    const { data: mine } = await db.from("telegram_login_identities").select("subject").eq("user_id", userId).maybeSingle();
    if (mine && mine.subject !== p.subject) return { ok: false, error: "আপনার অ্যাকাউন্টে অন্য একটি Telegram লগইন যুক্ত আছে। আগে সেটি সরান।" };
    const { error } = await db.from("telegram_login_identities").upsert({
      user_id: userId, subject: p.subject, telegram_user_id: p.telegram_user_id, username: p.username, name: p.name, last_login_at: new Date().toISOString(),
    }, { onConflict: "subject" });
    if (error) throw error;
    // Login with "telegram:bot_access": the bot may message this user, so connect the chat too.
    if (p.bot_access && p.telegram_user_id) {
      const { data: r } = await db.rpc("tg_link_chat_from_login", { _user: userId, _tg_user: p.telegram_user_id, _username: p.username, _first_name: p.name });
      if (r?.ok) await planTelegram(db, new Date(), userId).catch(() => {});
    }
    await db.from("admin_audit_logs").insert({ actor_id: userId, action: "telegram_login_linked", target_table: "telegram_login_identities", target_id: userId, details: { telegram_user_id: p.telegram_user_id } });
    return { ok: true };
  };

  try {
    switch (b.action) {
      case "start": {
        if (!clientId || !clientSecret || !siteUrl) return json({ ok: false, error: "Telegram লগইন এখনো চালু করা হয়নি।" }, 503);
        if (!validClient(b.client)) return json({ ok: false, error: "bad client" }, 400);
        const purpose = b.purpose === "link" ? "link" : "login";
        const user = purpose === "link" ? await currentUser() : null;
        if (purpose === "link" && !user) return json({ ok: false, error: "লগইন করুন।" }, 401);
        const { count } = await db.from("telegram_oauth_states").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 60000).toISOString());
        if ((count || 0) > 300) return json({ ok: false, error: "অনেক অনুরোধ, একটু পরে চেষ্টা করুন।" }, 429);
        const state = randomToken(32), verifier = randomToken(48), nonce = randomToken(16);
        const { error } = await db.from("telegram_oauth_states").insert({
          state_hash: await sha256Hex(state), code_verifier: verifier, nonce, purpose, user_id: user?.id || null,
          client_hash: await sha256Hex(b.client), expires_at: new Date(Date.now() + 10 * 60000).toISOString(),
        });
        if (error) throw error;
        const url = new URL(`${ISSUER}/auth`);
        url.search = new URLSearchParams({
          client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid profile telegram:bot_access",
          state, nonce, code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256",
        }).toString();
        return json({ ok: true, url: url.toString() });
      }
      case "complete": {
        if (!clientId || !clientSecret) return json({ ok: false, error: "Telegram লগইন এখনো চালু করা হয়নি।" }, 503);
        if (typeof b.code !== "string" || typeof b.state !== "string" || !validClient(b.client)) return json({ ok: false, error: "bad request" }, 400);
        const { data: st, error: stErr } = await db.rpc("tg_take_oauth_state", { _state_hash: await sha256Hex(b.state) });
        if (stErr) throw stErr;
        if (!st) return json({ ok: false, error: "লগইনের মেয়াদ শেষ বা আগেই ব্যবহার হয়েছে। আবার চেষ্টা করুন।" }, 400);
        if (st.client_hash !== await sha256Hex(b.client)) return json({ ok: false, error: "এই লগইন অন্য ব্রাউজারে শুরু হয়েছিল।" }, 400);
        const res = await fetch(`${ISSUER}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
          body: new URLSearchParams({ grant_type: "authorization_code", code: b.code, redirect_uri: redirectUri, client_id: clientId, code_verifier: st.code_verifier }).toString(),
        });
        const tok = await res.json().catch(() => ({}));
        if (!res.ok || !tok.id_token) return json({ ok: false, error: `Telegram লগইন ব্যর্থ (${res.status})` }, 400);
        const { payload } = await jwtVerify(tok.id_token, JWKS, { issuer: ISSUER, audience: clientId });
        if (payload.nonce !== undefined && payload.nonce !== st.nonce) return json({ ok: false, error: "nonce mismatch" }, 400);
        const scope = typeof tok.scope === "string" ? tok.scope : "openid profile telegram:bot_access"; // omitted = as requested (RFC 6749 §5.1)
        const p = {
          subject: String(payload.sub), telegram_user_id: Number((payload as any).id) || null,
          username: (payload as any).preferred_username || null, name: (payload as any).name || null, bot_access: scope.split(" ").includes("telegram:bot_access"),
        };
        if (st.purpose === "link") {
          const r = await linkIdentity(st.user_id, p);
          return json(r.ok ? { ok: true, status: "linked" } : { ok: false, error: r.error }, r.ok ? 200 : 409);
        }
        const { data: idRow } = await db.from("telegram_login_identities").select("user_id").eq("subject", p.subject).maybeSingle();
        if (idRow) {
          await db.from("telegram_login_identities").update({ last_login_at: new Date().toISOString(), username: p.username, name: p.name }).eq("subject", p.subject);
          if (p.bot_access && p.telegram_user_id) await db.rpc("tg_link_chat_from_login", { _user: idRow.user_id, _tg_user: p.telegram_user_id, _username: p.username, _first_name: p.name });
          return json({ ok: true, ...(await sessionFor(idRow.user_id)) });
        }
        const ticket = randomToken(32);
        const { error } = await db.from("telegram_pending_logins").insert({
          ticket_hash: await sha256Hex(ticket), subject: p.subject, telegram_user_id: p.telegram_user_id, username: p.username, name: p.name,
          bot_access: p.bot_access, client_hash: await sha256Hex(b.client), expires_at: new Date(Date.now() + 15 * 60000).toISOString(),
        });
        if (error) throw error;
        return json({ ok: true, status: "not_linked", ticket, name: p.name, username: p.username });
      }
      case "claim": case "create": {
        if (typeof b.ticket !== "string" || !validClient(b.client)) return json({ ok: false, error: "bad request" }, 400);
        const user = b.action === "claim" ? await currentUser() : null;
        if (b.action === "claim" && !user) return json({ ok: false, error: "লগইন করুন।" }, 401);
        const { data: pending, error: pErr } = await db.rpc("tg_take_pending_login", { _ticket_hash: await sha256Hex(b.ticket) });
        if (pErr) throw pErr;
        if (!pending) return json({ ok: false, error: "মেয়াদ শেষ। আবার Telegram দিয়ে লগইন করুন।" }, 400);
        if (pending.client_hash !== await sha256Hex(b.client)) return json({ ok: false, error: "এই লগইন অন্য ব্রাউজারে শুরু হয়েছিল।" }, 400);
        if (b.action === "claim") {
          const r = await linkIdentity(user!.id, pending);
          return json(r.ok ? { ok: true, status: "linked" } : { ok: false, error: r.error }, r.ok ? 200 : 409);
        }
        const { data: taken } = await db.from("telegram_login_identities").select("user_id").eq("subject", pending.subject).maybeSingle();
        if (taken) return json({ ok: true, ...(await sessionFor(taken.user_id)) });
        // New account for a Telegram-only user. ".invalid" is a reserved domain, so nothing is ever mailed
        // there; email reminders stay off for this account (the user can add a real email later).
        const email = `telegram-${pending.telegram_user_id || crypto.randomUUID()}@users.telegram.invalid`;
        const { data: created, error: cErr } = await db.auth.admin.createUser({
          email, email_confirm: true, user_metadata: { full_name: pending.name || pending.username || "Telegram user", via: "telegram" },
        });
        if (cErr) throw cErr;
        const uid = created.user!.id;
        await db.from("notification_preferences").upsert({ user_id: uid, email_enabled: false }, { onConflict: "user_id" });
        await db.from("profiles").update({ welcome_sent_at: new Date().toISOString() }).eq("id", uid);
        const r = await linkIdentity(uid, pending);
        if (!r.ok) return json({ ok: false, error: r.error }, 409);
        return json({ ok: true, ...(await sessionFor(uid)) });
      }
      case "unlink": {
        const user = await currentUser();
        if (!user) return json({ ok: false, error: "লগইন করুন।" }, 401);
        if (String(user.email || "").endsWith("@users.telegram.invalid")) return json({ ok: false, error: "এই অ্যাকাউন্টে শুধু Telegram দিয়েই লগইন করা যায়, তাই এটি সরানো যাবে না।" }, 409);
        await db.from("telegram_login_identities").delete().eq("user_id", user.id);
        return json({ ok: true });
      }
      default:
        return json({ ok: false, error: "unknown action" }, 400);
    }
  } catch (e) {
    console.warn("telegram-auth", b?.action, String((e as Error)?.message || e).slice(0, 200));
    return json({ ok: false, error: "Telegram লগইনে সমস্যা হয়েছে। আবার চেষ্টা করুন।" }, 500);
  }
});
