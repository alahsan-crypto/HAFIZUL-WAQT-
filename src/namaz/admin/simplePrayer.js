// Simple admin page (one per prayer): the three rules it owns, as plain data.
// Pure helpers, unit-tested. The engine (scheduler + dispatcher) does the rest.

export const SIMPLE_PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
export const SIMPLE_KEYS = ["push", "email_before", "email_missed"];
export const simpleKey = (prayer, kind) => `${prayer}:${kind}`;
export const EMAIL_BEFORE_OPTIONS = [0, 5, 10, 15];
export const EMAIL_MISSED_OPTIONS = [0, 15, 30, 60];
export const ADHAN_OPTIONS = ["first", "all", "none"];

export const DEFAULT_TEXT = {
  push: { title: "{{prayer}}-এর সময় হয়েছে", body: "ওয়াক্ত শুরু হয়েছে। জামাত {{jamaat}} · {{location}}। নামাজের প্রস্তুতি নিন।" },
  email_before: { title: "{{prayer}}-এর জামাত {{minutes}} মিনিট পরে", body: "{{location}}-এ জামাত {{time}}-এ। এখনই অজু করে প্রস্তুত হন।" },
  email_missed: { title: "{{prayer}} কি পড়েছেন?", body: "জামাত {{time}}-এ হয়ে গেছে, কিন্তু আপনি এখনো \"পড়েছি\" চিহ্ন দেননি। ওয়াক্ত থাকতেই পড়ে নিন।" },
};

const PRAYED_BUTTON = [{ label: "নামাজ পড়েছি", action: "prayed" }];

/** The page's settings, read from the rules (defaults when a rule does not exist yet). */
export function readSimple(prayer, rules = []) {
  const find = (kind) => rules.find((r) => r.simple_key === simpleKey(prayer, kind)) || null;
  const push = find("push"), before = find("email_before"), missed = find("email_missed");
  return {
    push_on: push ? push.is_active !== false : true,
    count: push ? Number(push.repeat_count) || 5 : 5,
    adhan: push ? push.adhan_play === "none" ? "none" : push.adhan_play === "all" ? "all" : "first" : "first",
    title: push?.title || DEFAULT_TEXT.push.title,
    body: push?.body || DEFAULT_TEXT.push.body,
    email_before: before && before.is_active !== false ? Math.abs(Number(before.offset_minutes)) || 10 : 0,
    email_missed: missed && missed.is_active !== false ? Math.abs(Number(missed.offset_minutes)) || 30 : 0,
  };
}

/**
 * Rows to write for one prayer: { upserts: [{simple_key, row}], deactivate: [ids] }.
 * Saving the simple page switches off every other message of this prayer
 * (the old, hand-made ones), so nothing goes twice.
 */
export function planSimpleSave(prayer, form, rules = []) {
  const byKey = (k) => rules.find((r) => r.simple_key === simpleKey(prayer, k)) || null;
  const base = { prayer, nasihat: null, adhan_audio_url: null, sort_order: 0 };
  const rows = {
    push: {
      ...base, rule_type: "until_jamaat", channels: ["push"], offset_minutes: 0,
      repeat_count: Math.min(30, Math.max(1, Number(form.count) || 5)), repeat_interval_minutes: 5,
      title: String(form.title || DEFAULT_TEXT.push.title).slice(0, 120), body: String(form.body || DEFAULT_TEXT.push.body).slice(0, 1000),
      email_subject: null, buttons: PRAYED_BUTTON, adhan_play: form.adhan === "none" ? "none" : form.adhan === "all" ? "all" : "first",
      is_active: Boolean(form.push_on),
    },
    email_before: {
      ...base, rule_type: "jamaat", channels: ["email"], offset_minutes: -(Number(form.email_before) || 10), repeat_count: 1, repeat_interval_minutes: 5,
      ...DEFAULT_TEXT.email_before, email_subject: null, buttons: PRAYED_BUTTON, adhan_play: "none", is_active: Number(form.email_before) > 0,
    },
    email_missed: {
      ...base, rule_type: "jamaat", channels: ["email"], offset_minutes: Number(form.email_missed) || 30, repeat_count: 1, repeat_interval_minutes: 5,
      ...DEFAULT_TEXT.email_missed, email_subject: null, buttons: PRAYED_BUTTON, adhan_play: "none", is_active: Number(form.email_missed) > 0,
    },
  };
  const upserts = [];
  for (const k of SIMPLE_KEYS) {
    const existing = byKey(k);
    const row = rows[k];
    // A switched-off Gmail rule that never existed is not created.
    if (!existing && !row.is_active) continue;
    // Keep the admin's earlier minutes when a Gmail rule is only switched off.
    if (existing && !row.is_active && k !== "push") row.offset_minutes = existing.offset_minutes;
    upserts.push({ simple_key: simpleKey(prayer, k), id: existing?.id || null, row });
  }
  const deactivate = rules.filter((r) => r.prayer === prayer && !r.simple_key && r.is_active !== false).map((r) => r.id);
  return { upserts, deactivate };
}
