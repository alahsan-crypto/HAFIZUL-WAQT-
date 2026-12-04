// Plain helpers for the super admin pages (kept out of component files).

/** Old admin addresses → their place in the new side menu. */
export const OLD_ADMIN_PATHS = {
  "notify-email": "waqt/fajr", notifications: "reports", templates: "settings/templates", prayer: "settings/prayer",
  "waqt-calendar": "settings/waqt-calendar", mosques: "jamaat-calendar", platform: "settings/platform",
};

/** announcement row → [label, colour]. Mapping onto existing columns:
 *  খসড়া = not published; ইঞ্জিন পাঠাবে = published + notify_users; হাতে পাঠাব = published, no auto-notify. */
export function annState(a, now = new Date()) {
  if (a.cancelled_at) return ["বাতিল", "text-gray-500"];
  if (a.notified_at) return ["পাঠানো হয়েছে", "text-green-600"];
  if (!a.is_published) return ["খসড়া", "text-gray-500"];
  if (!a.notify_users) return ["হাতে পাঠানোর অপেক্ষায়", "text-blue-600"];
  return new Date(a.starts_at) > now ? ["নির্ধারিত (ইঞ্জিন পাঠাবে)", "text-[#C9A227]"] : ["এক মিনিটের মধ্যে যাবে", "text-blue-600"];
}
export const modeOf = (a) => (!a.is_published ? "draft" : a.notify_users ? "auto" : "manual");
export const modeColumns = (mode) => ({ is_published: mode !== "draft", notify_users: mode === "auto" });

/** A copy of a message: new row, switched off, marked "(কপি)". */
export function copyRuleRow(r) {
  const out = { ...r, title: `${r.title} (কপি)`.slice(0, 120), is_active: false };
  for (const k of ["id", "version", "created_at", "updated_at", "split_from"]) delete out[k];
  return out;
}
