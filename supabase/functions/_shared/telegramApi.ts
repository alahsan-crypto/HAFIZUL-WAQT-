// Telegram Bot API client. The token comes only from the TELEGRAM_BOT_TOKEN Edge Function
// secret and never appears in logs, errors or responses.
export function telegramConfigured(): boolean {
  return Boolean(Deno.env.get("TELEGRAM_BOT_TOKEN"));
}

const base = () => (Deno.env.get("TELEGRAM_API_BASE") || "https://api.telegram.org").replace(/\/$/, "");

export type TgResult = { ok: boolean; status: number; body: any };

/** Raw call: { ok, status, body } (body is Telegram's JSON). Network errors → status 0. */
export async function tgRequest(method: string, params: Record<string, unknown> = {}, timeoutMs = 10000): Promise<TgResult> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return { ok: false, status: 0, body: { description: "TELEGRAM_BOT_TOKEN is not set" } };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base()}/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params), signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok && body?.ok === true, status: res.status, body };
  } catch (e) {
    const msg = String((e as Error)?.message || e).split(token).join("***");
    return { ok: false, status: 0, body: { description: `network: ${msg}`.slice(0, 200) } };
  } finally {
    clearTimeout(timer);
  }
}

/** Call that throws on failure (webhook replies). */
export async function tgCall(method: string, params: Record<string, unknown> = {}) {
  const r = await tgRequest(method, params);
  if (!r.ok) throw new Error(`Telegram ${method} ${r.status}: ${String(r.body?.description || "error").slice(0, 160)}`);
  return r.body.result;
}

/** Constant-time comparison for the webhook secret header. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a || ""), y = new TextEncoder().encode(b || "");
  if (x.length !== y.length || !x.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
