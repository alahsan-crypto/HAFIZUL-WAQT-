// Live network layout and link state for the Intelligence Center (kept apart for fast refresh and tests).
// Where each node sits on the live network (SVG 1000 x 560).
export const LAYOUT = {
  admin_panel: [90, 60, "অ্যাডমিন প্যানেল", "Admin panel"],
  ai_bridge: [300, 70, "AI ব্রিজ", "AI bridge"],
  gemini_live: [110, 210, "Gemini Live এজেন্ট", "Gemini Live agent"],
  gemini_api: [120, 360, "Gemini API", "Gemini API"],
  central_engine: [470, 210, "কেন্দ্রীয় ইঞ্জিন", "Central engine"],
  auth: [250, 480, "Auth", "Auth"],
  database: [430, 410, "ডাটাবেস", "Database"],
  scheduler: [690, 90, "শিডিউলার", "Scheduler"],
  prayer_engine: [900, 40, "নামাজ ইঞ্জিন", "Prayer engine"],
  routine_engine: [900, 130, "রুটিন ইঞ্জিন", "Routine engine"],
  attendance_engine: [900, 220, "হাজিরা ইঞ্জিন", "Attendance"],
  notification_queue: [690, 300, "নোটিফিকেশন কিউ", "Queue"],
  push_service: [850, 380, "Push (FCM/Web)", "Push (FCM/Web)"],
  android_app: [950, 300, "অ্যান্ড্রয়েড অ্যাপ", "Android app"],
  gmail: [850, 480, "Gmail", "Gmail"],
  voice_call: [650, 500, "ভয়েস কল", "Voice call"],
  messenger: [520, 520, "মেসেঞ্জার/ইনবক্স", "Messenger/inbox"],
};
// Links the system is expected to use; shown grey (NOT AVAILABLE) until a real measurement exists.
export const EXPECTED = [
  "admin_panel>central_engine", "central_engine>database", "central_engine>gemini_api", "gemini_live>ai_bridge", "ai_bridge>database",
  "voice_call>gemini_live", "scheduler>notification_queue", "notification_queue>database", "notification_queue>push_service",
  "notification_queue>gmail", "notification_queue>messenger", "notification_queue>voice_call", "push_service>android_app",
  "central_engine>push_service", "central_engine>gmail",
];

/** ok / slow / failed / none for one link (from its measured counters). */
export function edgeState(e) {
  if (!e || !e.calls) return "none";
  if (e.last_status === "failed" || (e.failed > 0 && e.failed >= e.ok)) return "failed";
  if (e.last_status === "slow" || e.slow > 0 || e.failed > 0) return "slow";
  return "ok";
}
