// Sends automatic emails from the owner's personal Gmail through the Gmail API
// (OAuth 2.0, refresh token). Secrets live only in Supabase function secrets:
// GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER.
// Nothing here is sent to the browser.
import { buildRawMessage, formatFrom } from "./gmailMime.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const REQUIRED = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "GMAIL_SENDER"];

export type GmailResult = { ok: boolean; id?: string; status?: number; error?: string; permanent?: boolean };

let cachedToken: { value: string; expiresAt: number } | null = null;

export function gmailConfigured(): boolean {
  return REQUIRED.every((name) => Boolean(Deno.env.get(name)));
}

/** Health probe for the Central Engine: a fresh Gmail OAuth refresh, timed. The token is never returned. */
export async function probeGmail(): Promise<{ ok: boolean; ms: number; error?: string }> {
  const t0 = performance.now();
  try {
    cachedToken = null;
    await accessToken();
    return { ok: true, ms: performance.now() - t0 };
  } catch (e) {
    return { ok: false, ms: performance.now() - t0, error: String((e as Error)?.message || e).slice(0, 200) };
  }
}

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GMAIL_CLIENT_ID") || "",
      client_secret: Deno.env.get("GMAIL_CLIENT_SECRET") || "",
      refresh_token: Deno.env.get("GMAIL_REFRESH_TOKEN") || "",
      grant_type: "refresh_token",
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // Keep Google's error code (e.g. invalid_grant = refresh token revoked/expired) — never the token.
    const code = String(body.error || "").replace(/[^a-z_]/gi, "").slice(0, 40);
    const desc = String(body.error_description || "").replace(/[A-Za-z0-9_\-.\/]{30,}/g, "[redacted]").slice(0, 160);
    const hint = code === "invalid_grant" ? " (refresh token expired or revoked — reconnect Gmail)" : "";
    throw new Error(`Gmail token refresh failed: HTTP ${res.status}${code ? " " + code : ""}${desc ? ": " + desc : ""}${hint}`);
  }
  cachedToken = { value: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return cachedToken.value;
}

export async function sendGmail({ to, subject, html, text, headers, fromName }: {
  to: string; subject: string; html?: string; text?: string; headers?: Record<string, string>; fromName?: string;
}): Promise<GmailResult> {
  try {
    const sender = Deno.env.get("GMAIL_SENDER") || "";
    const raw = buildRawMessage({
      from: formatFrom(fromName || "HAFIZUL WAQT", sender), to, subject, html, text, headers,
    });
    const res = await fetch(SEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, id: body.id, status: res.status };
    // 4xx (except rate limit) will not succeed on retry: bad address, revoked grant, etc.
    return {
      ok: false,
      status: res.status,
      error: body.error?.message || `HTTP ${res.status}`,
      permanent: res.status >= 400 && res.status < 500 && res.status !== 429,
    };
  } catch (e) {
    // Network failure or token refresh failure: retry later.
    return { ok: false, error: String((e as Error).message || e) };
  }
}
