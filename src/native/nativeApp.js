// The portal inside the two Android apps (HAFIZUL WAQT and AL AHSAN MESSAGE).
// Both apps run this site in their OWN Capacitor WebView (no Chrome, no Trusted Web Activity). The native side
// exposes the "HwNative" plugin (android/*/src/main/java/.../HwNativePlugin.java). Notifications in the apps come
// through Firebase (FCM) to the native code, so Web Push / the service worker are not used there.
import { Capacitor, registerPlugin } from "@capacitor/core";

export const HwNative = registerPlugin("HwNative");

const UA_HW = "HafizulWaqtApp/";
const UA_MSG = "AlAhsanMessageApp/";

/** Running inside one of the native Android apps? */
export function isNativeApp() {
  try {
    if (Capacitor.isNativePlatform()) return true;
    const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
    return ua.includes(UA_HW) || ua.includes(UA_MSG);
  } catch { return false; }
}

/** "hafizul_waqt", "al_ahsan_message" or null (website). */
export function nativeAppKind() {
  if (!isNativeApp()) return null;
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  return ua.includes(UA_MSG) ? "al_ahsan_message" : "hafizul_waqt";
}

/** Native permission / link state; null on the website or when the plugin is missing. */
export async function nativeStatus() {
  if (!isNativeApp()) return null;
  try { return await HwNative.getStatus(); } catch { return null; }
}

const LINK_KEY = "hw-native-linked-user";

/**
 * Links this phone to the signed-in account without any manual step: a one-time code from the voice-call
 * function is claimed by the native side, which then registers its FCM token. Runs again when another account
 * signs in on the same phone. Also turns on push delivery for the account (the user granted Android's
 * notification permission in the app's first-run screen; that is the consent).
 */
export async function ensureNativeLinked(supabase, user, { force = false } = {}) {
  if (!isNativeApp() || !supabase || !user) return { ok: false, reason: "not_app" };
  const status = await nativeStatus();
  if (!status) return { ok: false, reason: "no_plugin" };
  let already = false;
  try { already = localStorage.getItem(LINK_KEY) === user.id; } catch { /* storage blocked */ }
  if (!status.linked || !already || force) {
    const { data, error } = await supabase.functions.invoke("voice-call", { body: { action: "link_code", app: status.app } });
    if (error || !data?.ok || !data?.code) return { ok: false, reason: data?.error || error?.message || "link_code failed" };
    try { await HwNative.link({ code: data.code }); }
    catch (e) { return { ok: false, reason: String(e?.message || e) }; }
    try { localStorage.setItem(LINK_KEY, user.id); localStorage.setItem("hw-native-call-linked", status.app === "hafizul_waqt" ? "1" : "0"); } catch { /* storage blocked */ }
  }
  if (status.notifications) {
    const { data: current } = await supabase.from("notification_preferences").select("push_enabled,push_consent_at").eq("user_id", user.id).maybeSingle();
    if (!current?.push_enabled || !current?.push_consent_at) {
      await supabase.from("notification_preferences").upsert({
        user_id: user.id, push_enabled: true, push_consent_at: current?.push_consent_at || new Date().toISOString(),
      }, { onConflict: "user_id" });
      await supabase.rpc("hw_plan_mine").then(() => {}, () => {});
    }
  }
  return { ok: true, status: await nativeStatus() };
}

/** Ask the HAFIZUL WAQT app to re-read upcoming AI calls now. */
export async function nativeSyncCalls() {
  if (nativeAppKind() !== "hafizul_waqt") return false;
  try { await HwNative.syncCalls(); return true; } catch { return false; }
}

export async function nativeOpen(method) {
  if (!isNativeApp()) return false;
  try { await HwNative[method](); return true; } catch { return false; }
}
