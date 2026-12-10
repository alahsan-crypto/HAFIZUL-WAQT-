// Browser push (Web Push + service worker) helpers.
// Public half of the Web Push (VAPID) key pair; not a secret. VITE_VAPID_PUBLIC_KEY overrides it.
// It must be the same key as the VAPID_PUBLIC_KEY secret in Supabase, otherwise every push fails
// with 403 "VAPID credentials ... do not correspond". The fallback is the live HAFIZUL WAQT key.
export const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || "BIYk7XWn30E2eJBVR3cqj9sTG1yPxhYvKPTTMOId6Eiv7HsIfeVrvaMdt7KHd918jnpE1cTWf8wX7bYnsjnLmSY";
export const SW_URL = "/namaz-sw.js";
// The whole site is one installable app (prayer, routine, messages), so the worker covers "/".
export const SW_SCOPE = "/";
const OLD_SCOPE_PATH = "/namaz";
let movedFromOldScope = false;

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** True once: this device had push on the old /namaz worker, which was just retired. */
export const pushWasMoved = () => movedFromOldScope;

export async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
  // Earlier versions installed the worker for /namaz only. Retire it (and its push
  // subscription) so a message never rings twice; the caller subscribes again on "/".
  try {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      if (r === reg || !new URL(r.scope).pathname.startsWith(OLD_SCOPE_PATH)) continue;
      const old = await r.pushManager.getSubscription().catch(() => null);
      if (old) { movedFromOldScope = true; await old.unsubscribe().catch(() => {}); }
      await r.unregister().catch(() => {});
    }
  } catch { /* getRegistrations not available: nothing to move */ }
  return reg;
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (!reg || new URL(reg.scope).pathname !== SW_SCOPE) return null;
  return reg.pushManager.getSubscription();
}

/** Was this subscription made with the current VAPID key? (Unknown counts as yes.) */
export function sameServerKey(sub, key = VAPID_PUBLIC_KEY) {
  const have = sub?.options?.applicationServerKey;
  if (!have || !key) return true;
  const a = new Uint8Array(have);
  const b = urlBase64ToUint8Array(key);
  return a.length === b.length && a.every((v, i) => v === b[i]);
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
  const reg = await registerServiceWorker();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // Made with an older key: the push service would reject every message (403). Replace it.
  let staleEndpoint = null;
  if (sub && !sameServerKey(sub)) { staleEndpoint = sub.endpoint; await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
  const json = sub.toJSON();
  if (staleEndpoint && staleEndpoint !== json.endpoint) await supabase.from("push_subscriptions").delete().eq("endpoint", staleEndpoint);
  // Saved on the server: if this browser was subscribed for another account before (two accounts on one
  // phone), the endpoint moves to the account signed in now (a plain upsert hit RLS on the other user's row).
  let { error } = await supabase.rpc("push_subscription_save", {
    _endpoint: json.endpoint, _p256dh: json.keys.p256dh, _auth: json.keys.auth,
    _user_agent: navigator.userAgent.slice(0, 300), _device_label: deviceLabel(),
  });
  if (error && (error.code === "PGRST202" || /push_subscription_save/.test(error.message || ""))) {
    // Backend not updated yet: the previous way (works when the endpoint is not another account's).
    ({ error } = await supabase.from("push_subscriptions").upsert({
      user_id: userId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth,
      user_agent: navigator.userAgent.slice(0, 300), device_label: deviceLabel(), is_active: true, failure_count: 0,
    }, { onConflict: "endpoint" }));
  }
  if (error) throw error;
  try { localStorage.removeItem(PUSH_OFF_KEY); } catch { /* private mode */ }
  await rememberPushIdentity(reg, supabase, json);
  return sub;
}

// The user switched push off on this device: the portal must not quietly subscribe it again.
export const PUSH_OFF_KEY = "hw-push-off";
export const pushTurnedOff = () => { try { return localStorage.getItem(PUSH_OFF_KEY) === "1"; } catch { return false; } };

/** URL of the public push-receipt function (also renews rotated subscriptions). */
export function renewUrl(supabase) {
  const base = String(supabase?.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  return base ? `${base}/functions/v1/push-receipt` : "";
}

/**
 * Give the service worker what it needs to re-register a rotated subscription by itself
 * (pushsubscriptionchange fires while the site is closed): the current endpoint, its auth secret
 * (known only to this browser and our server, so it proves ownership) and the renewal URL.
 */
export async function rememberPushIdentity(reg, supabase, json) {
  const url = renewUrl(supabase);
  if (!url || !json?.endpoint || !json?.keys?.auth) return false;
  const target = reg?.active || reg?.waiting || reg?.installing || navigator.serviceWorker?.controller;
  if (!target) return false;
  target.postMessage({ type: "push-identity", endpoint: json.endpoint, auth: json.keys.auth, renew_url: url, key: VAPID_PUBLIC_KEY });
  return true;
}

export async function unsubscribePush(supabase) {
  try { localStorage.setItem(PUSH_OFF_KEY, "1"); } catch { /* private mode */ }
  const sub = await currentSubscription();
  if (!sub) return;
  await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

// ---- Install as an app (PWA) ----
// Chrome/Edge/Android fire "beforeinstallprompt" once, early; keep it so any page can offer "Install".
let deferredInstall = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { deferredInstall = e; window.dispatchEvent(new Event("hw-install-ready")); });
  window.addEventListener("appinstalled", () => { deferredInstall = null; window.dispatchEvent(new Event("hw-install-ready")); });
}
export const canInstall = () => Boolean(deferredInstall);
export const isStandalone = () =>
  typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
export const isIos = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
export async function promptInstall() {
  if (!deferredInstall) return false;
  const e = deferredInstall;
  deferredInstall = null;
  e.prompt();
  const choice = await e.userChoice.catch(() => null);
  window.dispatchEvent(new Event("hw-install-ready"));
  return choice?.outcome === "accepted";
}
