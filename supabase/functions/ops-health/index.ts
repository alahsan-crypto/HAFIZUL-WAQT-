// Ops health probes for the Admin Monitoring Center. Runs every minute from pg_cron (x-cron-secret) and on
// demand from the admin page ("Run probes now", admin JWT). Each probe measures a real request and stores
// { status, latency } through public.ops_record_probe; failures become incidents via ops_evaluate_alerts().
// Provider checks report only whether a setting is present, never its value.
import { adminClient, corsHeaders, isCronAuthorized, json } from "../_shared/server.ts";

type Probe = { component: string; status: "ok" | "warning" | "error"; message: string; details: Record<string, unknown> };

const has = (...names: string[]) => names.every((n) => Boolean(Deno.env.get(n)));

async function timed(component: string, label: string, fn: () => Promise<Response>, slowMs = 2500): Promise<Probe> {
  const t0 = performance.now();
  try {
    const res = await fn();
    const ms = Math.round(performance.now() - t0);
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return { component, status: "error", message: `${label}: HTTP ${res.status}`, details: { latency_ms: ms, http: res.status } };
    return { component, status: ms > slowMs ? "warning" : "ok", message: ms > slowMs ? `${label} slow (${ms} ms)` : `${label} ok`, details: { latency_ms: ms, http: res.status } };
  } catch (e) {
    return { component, status: "error", message: `${label}: ${String((e as Error).message || e).slice(0, 160)}`, details: { latency_ms: Math.round(performance.now() - t0) } };
  }
}

const withTimeout = (url: string, init: RequestInit = {}, ms = 8000) => fetch(url, { ...init, signal: AbortSignal.timeout(ms) });

export async function runProbes(db: ReturnType<typeof adminClient>) {
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || "";
  const site = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
  const auth = { apikey: key, Authorization: `Bearer ${key}` };
  const probes: Probe[] = await Promise.all([
    site ? timed("probe:website", "Website API", () => withTimeout(`${site}/api?action=public-settings`))
      : Promise.resolve<Probe>({ component: "probe:website", status: "warning", message: "SITE_URL not set", details: {} }),
    timed("probe:auth", "Auth service", () => withTimeout(`${base}/auth/v1/health`, { headers: { apikey: key } })),
    timed("probe:database", "Database REST", () => withTimeout(`${base}/rest/v1/platform_settings?select=key&limit=1`, { headers: auth })),
    timed("probe:storage", "Storage", () => withTimeout(`${base}/storage/v1/bucket`, { headers: auth })),
    timed("probe:functions", "Edge Functions", () => withTimeout(`${base}/functions/v1/push-receipt`, { method: "OPTIONS" })),
  ]);
  // Provider configuration (presence only). Missing optional channels are "warning", never "error".
  const cfg = {
    web_push: has("VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"),
    fcm: has("FCM_SERVICE_ACCOUNT_JSON"),
    gmail: has("GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"),
    turn: has("CLOUDFLARE_TURN_KEY_ID", "CLOUDFLARE_TURN_API_TOKEN") || has("TURN_URLS") || has("METERED_API_KEY"),
    gemini: has("GEMINI_API_KEY"),
    cron_secret: has("CRON_SECRET"),
  };
  const missing = Object.entries(cfg).filter(([, v]) => !v).map(([k]) => k);
  probes.push({
    component: "probe:providers",
    status: !cfg.web_push && !cfg.fcm ? "error" : missing.length ? "warning" : "ok",
    message: missing.length ? `Not configured: ${missing.join(", ")}` : "All providers configured",
    details: cfg,
  });
  for (const p of probes) await db.rpc("ops_record_probe", { _component: p.component, _status: p.status, _message: p.message, _details: p.details });
  await db.rpc("ops_evaluate_alerts");
  return probes;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const db = adminClient();
  if (!isCronAuthorized(req)) {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data } = jwt ? await db.auth.getUser(jwt) : { data: null as any };
    const uid = data?.user?.id;
    const { data: admin } = uid ? await db.rpc("is_admin", { _user_id: uid }) : { data: false };
    if (!admin) return json({ error: "unauthorized" }, 401);
  }
  try {
    return json({ ok: true, probes: await runProbes(db) });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
