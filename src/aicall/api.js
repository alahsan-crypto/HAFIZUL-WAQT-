import { isNativeApp, nativeAppKind, nativeSyncCalls } from "../native/nativeApp";

// Calls the voice-call Edge Function with the signed-in user's session.
export async function voiceCall(supabase, action, body = {}) {
  const { data, error } = await supabase.functions.invoke("voice-call", { body: { action, ...body } });
  if (error) {
    let detail = null;
    try { detail = await error.context?.json?.(); } catch { /* no body */ }
    return { ok: false, error: detail?.error || error.message, ...(detail || {}) };
  }
  return data || { ok: false, error: "empty answer" };
}

const DEVICE_COLS = "id,model,app_version,os_version,can_exact_alarm,can_full_screen,can_notify,last_seen_at,created_at";

/**
 * The user's phones linked to the HAFIZUL WAQT app (AI calls). Phones of the AL AHSAN MESSAGE app are left out:
 * they cannot ring AI calls. Before the "app" column exists (migration not yet applied) every phone counts.
 */
export async function hwAppDevices(supabase) {
  const q = (cols) => supabase.from("hw_call_devices").select(cols).is("revoked_at", null).order("created_at", { ascending: false });
  const r = await q(`${DEVICE_COLS},app`);
  if (!r.error) return { data: (r.data || []).filter((d) => (d.app || "hafizul_waqt") === "hafizul_waqt"), error: null };
  return q(DEVICE_COLS);
}

/** Running inside the HAFIZUL WAQT Android app (its own Capacitor WebView)? */
export function inAndroidApp() {
  try {
    if (isNativeApp()) return nativeAppKind() === "hafizul_waqt";
    if (document.referrer.startsWith("android-app://")) sessionStorage.setItem("hw-android-app", "1");
    if (new URLSearchParams(window.location.search).get("source") === "android") sessionStorage.setItem("hw-android-app", "1");
    return sessionStorage.getItem("hw-android-app") === "1";
  } catch { return false; }
}

/**
 * Inside the Android app with this phone linked: ask the native side to re-read upcoming AI calls
 * now (a reminder saved minutes before its start would otherwise wait for the 15-minute sync).
 * Opens hafizulwaqt://sync-calls, a native screen that closes itself at once.
 */
export function nativeCallSync() {
  try {
    if (isNativeApp()) { nativeSyncCalls(); return nativeAppKind() === "hafizul_waqt"; }
    if (!inAndroidApp() || localStorage.getItem("hw-native-call-linked") !== "1") return false;
    window.location.href = "hafizulwaqt://sync-calls";
    return true;
  } catch { return false; }
}
