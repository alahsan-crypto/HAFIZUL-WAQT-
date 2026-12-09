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

/** Running inside the installed Android app (Trusted Web Activity)? */
export function inAndroidApp() {
  try {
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
    if (!inAndroidApp() || localStorage.getItem("hw-native-call-linked") !== "1") return false;
    window.location.href = "hafizulwaqt://sync-calls";
    return true;
  } catch { return false; }
}
