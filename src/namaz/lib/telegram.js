// AL AHSAN NAMAZ Telegram bot: website helpers (connect link and "Login with Telegram").
// The login state is bound to this browser tab with a random value kept in sessionStorage,
// so a callback URL copied to another browser does not work.
const CLIENT_KEY = "tg_login_client";
const TICKET_KEY = "tg_login_ticket";

function randomClient() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function loginClient(create = false) {
  let c = sessionStorage.getItem(CLIENT_KEY);
  if (!c && create) { c = randomClient(); sessionStorage.setItem(CLIENT_KEY, c); }
  return c;
}

export const pendingTicket = {
  get: () => { try { return JSON.parse(sessionStorage.getItem(TICKET_KEY) || "null"); } catch { return null; } },
  set: (v) => sessionStorage.setItem(TICKET_KEY, JSON.stringify(v)),
  clear: () => sessionStorage.removeItem(TICKET_KEY),
};

async function call(supabase, body) {
  const { data, error } = await supabase.functions.invoke("telegram-auth", { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data && data.ok === false) throw new Error(data.error || "error");
  return data;
}

/** Sends the browser to Telegram's login page. purpose: "login" | "link" (signed in). */
export async function startTelegramLogin(supabase, purpose = "login", returnTo = "/namaz") {
  const client = loginClient(true);
  sessionStorage.setItem("tg_login_return", /^\/(?!\/)/.test(returnTo) ? returnTo : "/namaz");
  const data = await call(supabase, { action: "start", purpose, client });
  window.location.assign(data.url);
}

export const telegramAuth = (supabase, body) => call(supabase, { ...body, client: loginClient() });

/** Turns the server's one-time token into a normal Supabase session. */
export async function signInWithTokenHash(supabase, tokenHash) {
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (error) throw error;
}

/** https://t.me/<bot>?start=<token> — opens the bot with the one-time connect token. */
export const botLink = (username, token) => `https://t.me/${encodeURIComponent(username)}${token ? `?start=${encodeURIComponent(token)}` : ""}`;
