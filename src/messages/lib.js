// HAFIZUL WAQT Messenger: small pure helpers (tested in __tests__/lib.test.js).

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
export const bnNum = (v) => String(v).replace(/\d/g, (d) => BN_DIGITS[d]);

/** Same rules as public.normalize_member_id: "hw1002", "AA-001002", "1002" -> "HW-001002". */
export function normalizeMemberId(input) {
  const v = String(input || "").replace(/\s/g, "").toUpperCase()
    .replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  if (/^[0-9]{1,9}$/.test(v)) return `HW-${v.padStart(6, "0")}`;
  const m = v.match(/^(HW|AA)-?([0-9]{1,9})$/);
  if (m) return `HW-${m[2].padStart(6, "0")}`;
  return v;
}
export const looksLikeMemberId = (input) => /^HW-[0-9]{6,9}$/.test(normalizeMemberId(input));

/** Time under a message: "১০:৩০ PM" today, otherwise date too. */
export function messageTime(iso, lang = "bn", now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const sameDay = d.toDateString() === now.toDateString();
  const opts = sameDay ? { hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  try { return new Intl.DateTimeFormat(locale, opts).format(d); } catch { return d.toLocaleString(); }
}

/** Day heading between messages ("আজ", "গতকাল", or the date). */
export function dayLabel(iso, lang = "bn", now = new Date()) {
  const d = new Date(iso);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return lang === "bn" ? "আজ" : "Today";
  if (diff === 1) return lang === "bn" ? "গতকাল" : "Yesterday";
  try { return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).format(d); }
  catch { return d.toDateString(); }
}

/** Messages (oldest first) with a day heading wherever the day changes. */
export function withDayBreaks(messages = [], lang = "bn", now = new Date()) {
  const out = [];
  let last = null;
  for (const m of messages) {
    const key = new Date(m.created_at).toDateString();
    if (key !== last) { out.push({ type: "day", key: `day-${key}`, label: dayLabel(m.created_at, lang, now) }); last = key; }
    out.push({ type: "msg", key: m.id, msg: m });
  }
  return out;
}

/** Add or replace messages by id and keep them in time order (realtime + own sends never duplicate). */
export function mergeMessages(list = [], incoming = []) {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) if (m?.id) byId.set(m.id, { ...(byId.get(m.id) || {}), ...m });
  return [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id)));
}

/** "Seen" for my latest message once the other person has read past it. */
export function seenUpTo(otherLastReadAt, message) {
  if (!otherLastReadAt || !message?.created_at) return false;
  return new Date(otherLastReadAt).getTime() >= new Date(message.created_at).getTime();
}

/** Display name for a chat partner. */
export const partnerName = (row, lang = "bn") =>
  (row?.other_name && String(row.other_name).trim()) || row?.other_member_id || (lang === "bn" ? "ব্যবহারকারী" : "User");

/** Two letters for the avatar circle. */
export function initials(name = "") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}
