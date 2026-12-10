/**
 * Which phone app gets a native (FCM) notification, and which browser subscriptions still get Web Push.
 * Plain JavaScript (no imports): used by the dispatcher (Deno) and unit tests (Vitest).
 *
 * Two Android apps can be linked to one account:
 *   hafizul_waqt      - HAFIZUL WAQT (prayer, routine, AI calls; package org.alahsan.hafizulwaqt)
 *   al_ahsan_message  - AL AHSAN MESSAGE (chats and calls; package bd.org.alahsan.message)
 * Rules:
 *   - Chat messages and person-to-person calls go to AL AHSAN MESSAGE when the user has it, otherwise to
 *     HAFIZUL WAQT (the old behaviour).
 *   - Everything else (prayer, routine, official/system) goes to HAFIZUL WAQT when the user has it,
 *     otherwise to AL AHSAN MESSAGE, so a user with only the Messenger app still gets them.
 *   - When AL AHSAN MESSAGE received a chat notification natively, Android browser subscriptions are
 *     skipped for that job (the same phone would otherwise ring twice); desktop browsers still get it.
 */
export const APPS = Object.freeze({ HW: "hafizul_waqt", MESSAGE: "al_ahsan_message" });

export const CHAT_KINDS = Object.freeze(["chat_message", "chat_call", "chat_missed_call"]);

export function isChatJob(job, category) {
  return CHAT_KINDS.includes(job?.kind) || category === "messages" || category === "calls";
}

/** Devices (rows with user_id, fcm_token, app) of one user that should get this job natively. */
export function nativeTargets(devices, userId, chat) {
  const mine = (devices || []).filter((d) => d && d.user_id === userId && d.fcm_token);
  const app = (d) => d.app || APPS.HW;
  const message = mine.filter((d) => app(d) === APPS.MESSAGE);
  const hw = mine.filter((d) => app(d) !== APPS.MESSAGE);
  if (chat) return message.length ? message : hw;
  return hw.length ? hw : message;
}

const isAndroidAgent = (ua) => /Android/i.test(String(ua || ""));

/** Browser subscriptions that still get Web Push for this job. */
export function webTargets(subs, targets, chat) {
  const messageApp = (targets || []).some((d) => (d.app || APPS.HW) === APPS.MESSAGE);
  if (!chat || !messageApp) return subs || [];
  return (subs || []).filter((s) => !isAndroidAgent(s.user_agent));
}

/** FCM error bodies that mean the token is dead and should be removed. */
export function isDeadFcmToken(status, body) {
  const text = typeof body === "string" ? body : JSON.stringify(body || {});
  return status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(text)
    || (status === 400 && /INVALID_ARGUMENT/.test(text) && /token/i.test(text));
}
