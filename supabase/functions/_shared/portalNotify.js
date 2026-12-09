// Secure Notification API (server-to-server): request validation and job planning.
// Pure functions, unit-tested in src/__tests__/portalNotify.test.js.

export const API_CHANNELS = ["push", "in_app", "email"];
export const API_KINDS = ["prayer", "schedule", "routine", "task", "reminder", "activity", "progress", "system", "announcement", "other"];
const BN = "০১২৩৪৫৬৭৮৯";

/** Bengali digits to ASCII, spaces and dashes removed (IDs are stored exactly as issued). */
export const cleanMemberId = (v) => String(v ?? "").trim().replace(/[০-৯]/g, (d) => String(BN.indexOf(d))).replace(/[\s-]/g, "");

/** Only portal paths or https links may be opened from a notification. */
export function safeLink(link) {
  const s = String(link || "").trim();
  if (!s) return null;
  if (/^\/(?!\/)/.test(s)) return s.slice(0, 500);
  if (/^https:\/\//i.test(s)) return s.slice(0, 1000);
  return undefined; // invalid
}

/** Validates the API body; returns { errors, value }. */
export function validateNotifyRequest(b = {}) {
  const errors = [];
  const title = String(b.title || "").trim();
  const body = String(b.body || "").trim();
  const key = String(b.key || b.idempotency_key || "").trim();
  if (!title || title.length > 200) errors.push("title: 1-200 characters");
  if (body.length > 4000) errors.push("body: up to 4000 characters");
  if (!/^[A-Za-z0-9:._-]{6,120}$/.test(key)) errors.push("key: 6-120 characters [A-Za-z0-9:._-], unique per notification (prevents duplicates)");
  const link = safeLink(b.link);
  if (link === undefined) errors.push("link: must start with / or https://");
  const kind = b.kind ? String(b.kind) : "system";
  if (!API_KINDS.includes(kind)) errors.push(`kind: one of ${API_KINDS.join(", ")}`);
  const channels = Array.isArray(b.channels) && b.channels.length ? [...new Set(b.channels.map(String))] : ["push", "in_app"];
  if (channels.some((c) => !API_CHANNELS.includes(c))) errors.push(`channels: any of ${API_CHANNELS.join(", ")}`);
  let to = null;
  if (b.to === "all") to = "all";
  else if (Array.isArray(b.to) || typeof b.to === "string") {
    const ids = [...new Set((Array.isArray(b.to) ? b.to : [b.to]).map(cleanMemberId).filter(Boolean))];
    if (!ids.length) errors.push("to: \"all\" or one or more Customer IDs");
    else if (ids.length > 5000) errors.push("to: at most 5000 Customer IDs per request");
    else if (ids.some((id) => !/^\d{6,15}$/.test(id))) errors.push("to: Customer IDs are digits only");
    to = ids;
  } else errors.push("to: \"all\" or one or more Customer IDs");
  const language = b.language === "en" ? "en" : "bn";
  return { errors, value: { title, body, key, link: link || "/messages/notifications", kind, channels, to, language, important: Boolean(b.important) } };
}

/**
 * One job per user per channel. The inbox row is shared through payload.dedupe, so the
 * Notification Center shows each notification once even when it also went by push/Gmail,
 * and the idempotency key makes a repeated request (same key) a no-op.
 */
export function planPortalJobs(v, userIds = [], now = new Date()) {
  const rows = [];
  for (const uid of userIds) {
    for (const channel of v.channels) {
      rows.push({
        user_id: uid, channel, kind: "portal_notice", template_key: "portal_notice", scheduled_at: now.toISOString(), max_attempts: 4,
        idempotency_key: `${uid}:${channel}:api:${v.key}`,
        payload: { title: v.title, body: v.body, link: v.link, category: v.kind, language: v.language, important: v.important, dedupe: `api:${v.key}`, tag: `api:${v.key}` },
      });
    }
  }
  return rows;
}
