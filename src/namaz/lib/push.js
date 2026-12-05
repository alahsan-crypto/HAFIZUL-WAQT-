// Browser push (Web Push + service worker) helpers.
// Public half of the Web Push (VAPID) key pair; not a secret. VITE_VAPID_PUBLIC_KEY overrides it.
export const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || "BLrP4REFBmkiZRAC16STt246s4BXtoSwcknn3llSTUjvbZN94QOyOtv55YXvWtHN866QATFIClrxtzQeHcfyb20";
export const SW_URL = "/sw.js";
export const SW_SCOPE = "/";
const LEGACY_SCOPE_SUFFIX = "/namaz";

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
}

/** The root registration ("/"), not an older "/namaz" one. */
export async function rootRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  const regs = await navigator.serviceWorker.getRegistrations();
  return regs.find((r) => new URL(r.scope).pathname === SW_SCOPE) || null;
}

/**
 * Devices set up before the rebrand used a worker limited to /namaz. Remove that
 * registration and its subscription (and its database row), so each device gets
 * every reminder exactly once through the new worker.
 */
export async function retireLegacyWorker(supabase) {
  if (!("serviceWorker" in navigator)) return false;
  const regs = await navigator.serviceWorker.getRegistrations();
  let moved = false;
  for (const r of regs) {
    if (!new URL(r.scope).pathname.replace(/\/$/, "").endsWith(LEGACY_SCOPE_SUFFIX)) continue;
    try {
      const sub = await r.pushManager.getSubscription();
      if (sub) {
        if (supabase) await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
        await sub.unsubscribe();
        moved = true;
      }
    } catch { /* ignore */ }
    await r.unregister().catch(() => {});
  }
  return moved;
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await rootRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" : /Mac/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${br} · ${os}`;
}

/** Ask permission, subscribe this device and store the subscription for the user. */
export async function subscribePush(supabase, userId) {
  if (!pushSupported()) throw new Error("unsupported");
  if (!VAPID_PUBLIC_KEY) throw new Error("not_configured");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("blocked");
  await retireLegacyWorker(supabase);
  await registerServiceWorker();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
  const json = sub.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: userId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth,
    user_agent: navigator.userAgent.slice(0, 300), device_label: deviceLabel(), is_active: true, failure_count: 0,
  }, { onConflict: "endpoint" });
  if (error) throw error;
  return sub;
}

export async function unsubscribePush(supabase) {
  const sub = await currentSubscription();
  if (!sub) return;
  await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
