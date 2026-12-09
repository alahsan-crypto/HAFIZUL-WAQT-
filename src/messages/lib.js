// Al Ahsan Messenger: small pure helpers (tested in __tests__/lib.test.js).

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
export const bnNum = (v) => String(v).replace(/\d/g, (d) => BN_DIGITS[d]);
export const num = (v, lang = "bn") => (lang === "bn" ? bnNum(v) : String(v));

/** Reserved ID of the official HAFIZUL WAQT account (system messages and support). */
export const SYSTEM_ID = "09000000000";

/**
 * Same rules as public.normalize_member_id: every customer ID is "09" + 9 digits.
 * Old IDs keep working: "HW-001002" / "AA-001002" / "1002" -> "09000001002",
 * "9000001002" (leading zero lost) and "+8809000001002" too. Bangla digits are accepted.
 */
export function normalizeMemberId(input) {
  const v = String(input || "").replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))
    .replace(/[\s()]/g, "").toUpperCase();
  if (/^09[0-9]{9}$/.test(v)) return v;
  if (/^9[0-9]{9}$/.test(v)) return `0${v}`;
  if (/^\+?8809[0-9]{9}$/.test(v)) return v.slice(-11);
  const digits = v.replace(/-/g, "");
  if (/^09[0-9]{9}$/.test(digits)) return digits;
  if (/^[0-9]{1,9}$/.test(digits)) return `09${digits.padStart(9, "0")}`;
  const m = v.match(/^(HW|AA)-?([0-9]{1,9})$/);
  if (m) return `09${m[2].padStart(9, "0")}`;
  return v;
}
export const looksLikeMemberId = (input) => /^09[0-9]{9}$/.test(normalizeMemberId(input));
/** Easier to read aloud: "090 0000 1002". */
export const prettyId = (id) => (/^09[0-9]{9}$/.test(id || "") ? `${id.slice(0, 3)} ${id.slice(3, 7)} ${id.slice(7)}` : id || "");

/** Time under a message: "১০:৩০ PM" today, otherwise date too. */
export function messageTime(iso, lang = "bn", now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const sameDay = d.toDateString() === now.toDateString();
  const opts = sameDay ? { hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  try { return new Intl.DateTimeFormat(locale, opts).format(d); } catch { return d.toLocaleString(); }
}
/** Only the clock time (inside a bubble). */
export function clockTime(iso, lang = "bn") {
  if (!iso) return "";
  try { return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { hour: "numeric", minute: "2-digit" }).format(new Date(iso)); }
  catch { return new Date(iso).toLocaleTimeString(); }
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
  // A sent message replaces its "sending…" placeholder (same client_id).
  const sentClientIds = new Set([...byId.values()].filter((m) => !m.pending && m.client_id).map((m) => m.client_id));
  for (const [id, m] of byId) if (m.pending && sentClientIds.has(m.client_id)) byId.delete(id);
  return [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id)));
}

/** "Seen" for my message once the other person has read past it. */
export function seenUpTo(otherLastReadAt, message) {
  if (!otherLastReadAt || !message?.created_at) return false;
  return new Date(otherLastReadAt).getTime() >= new Date(message.created_at).getTime();
}

/** Tick state of my message: "pending" (clock), "sent" (✓), "delivered" (✓✓ grey), "read" (✓✓ blue). */
export function tickState(message, { readAt = null, deliveredAt = null } = {}) {
  if (message?.pending) return message.failed ? "failed" : "pending";
  const t = new Date(message?.created_at || 0).getTime();
  if (readAt && new Date(readAt).getTime() >= t) return "read";
  if (deliveredAt && new Date(deliveredAt).getTime() >= t) return "delivered";
  return "sent";
}

/** Group chat: everyone (except the sender) read / received it. */
export function groupTick(message, members = [], senderId) {
  const others = members.filter((m) => m.user_id !== senderId);
  if (!others.length) return tickState(message);
  const t = new Date(message.created_at).getTime();
  const all = (k) => others.every((m) => m[k] && new Date(m[k]).getTime() >= t);
  if (message?.pending) return message.failed ? "failed" : "pending";
  if (all("last_read_at")) return "read";
  if (all("last_delivered_at")) return "delivered";
  return "sent";
}

/** Display name for a chat row. */
export const partnerName = (row, lang = "bn") =>
  (row?.title && String(row.title).trim()) || (row?.other_name && String(row.other_name).trim()) || row?.other_member_id || (lang === "bn" ? "ব্যবহারকারী" : "User");

/** Two letters for the avatar circle. */
export function initials(name = "") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (Array.from(parts[0])[0] + (parts[1] ? Array.from(parts[1])[0] : "")).toUpperCase();
}

/** Online now / last seen text. */
export function lastSeenText(iso, lang = "bn", now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  if (now - d < 75000) return lang === "bn" ? "অনলাইন" : "online";
  const t = clockTime(iso, lang);
  const day = dayLabel(iso, lang, now);
  return lang === "bn" ? `সর্বশেষ দেখা ${day} ${t}` : `last seen ${day.toLowerCase()} at ${t}`;
}

// ---------- Media ----------
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const BLOCKED_MIME = ["text/html", "application/xhtml+xml", "image/svg+xml", "application/x-msdownload"];

/** Which message kind a picked file becomes (or null when it cannot be sent). */
export function fileKind(file) {
  const t = String(file?.type || "").toLowerCase();
  if (!t) {
    // Some phones give documents no type: send as a plain file unless the name looks like a web page/program.
    const ext = String(file?.name || "").toLowerCase().split(".").pop();
    return !file?.name || ["html", "htm", "xhtml", "svg", "exe", "js", "bat", "cmd", "scr"].includes(ext) ? null : "file";
  }
  if (BLOCKED_MIME.includes(t)) return null;
  if (t.startsWith("image/")) return "image";
  if (t.startsWith("video/")) return "video";
  if (t.startsWith("audio/")) return "audio";
  return "file";
}

/** Storage file name: safe characters only (matches the server check [A-Za-z0-9._-]). */
export function safeFileName(name = "file", rand = Math.random().toString(36).slice(2, 10)) {
  const dot = String(name).lastIndexOf(".");
  const ext = dot > 0 ? String(name).slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) : "";
  const base = (dot > 0 ? String(name).slice(0, dot) : String(name)).normalize("NFKD").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  return `${Date.now()}-${rand}-${base}${ext ? `.${ext}` : ""}`;
}

export function formatBytes(n, lang = "bn") {
  const b = Number(n) || 0;
  const v = b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`;
  return num(v, lang);
}
export function formatDuration(sec, lang = "bn") {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return num(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, lang);
}

/** Last-message text for previews (same words as the server's chat_preview). */
export function previewText(kind, body, lang = "bn") {
  const t = String(body || "").trim();
  const L = (bn, en) => (lang === "bn" ? bn : en);
  const label = {
    image: L("📷 ছবি", "📷 Photo"), video: L("🎬 ভিডিও", "🎬 Video"), voice: L("🎤 ভয়েস মেসেজ", "🎤 Voice message"),
    audio: L("🎵 অডিও", "🎵 Audio"), file: L("📄 ফাইল", "📄 File"),
  }[kind];
  if (!label) return t;
  return t ? `${label}: ${t}` : label;
}

/** Group reactions: [{emoji, count, mine}]. */
export function groupReactions(reactions = [], me) {
  const map = new Map();
  for (const r of reactions || []) {
    const cur = map.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false };
    cur.count += 1; if (r.user_id === me) cur.mine = true;
    map.set(r.emoji, cur);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/** Call log line: "আউটগোয়িং · ২:১৫", "মিসড কল". */
export function callLabel(c, lang = "bn") {
  const L = (bn, en) => (lang === "bn" ? bn : en);
  const dur = c.answered_at && c.ended_at ? (new Date(c.ended_at) - new Date(c.answered_at)) / 1000 : null;
  if (c.outgoing) {
    if (dur != null && ["ended", "active"].includes(c.status)) return `${L("আউটগোয়িং", "Outgoing")} · ${formatDuration(dur, lang)}`;
    return c.status === "declined" ? L("প্রত্যাখ্যাত", "Declined") : L("উত্তর পাওয়া যায়নি", "No answer");
  }
  if (["missed"].includes(c.my_status) || (c.status === "missed")) return L("মিসড কল", "Missed call");
  if (c.my_status === "declined") return L("আপনি কেটে দিয়েছেন", "You declined");
  if (dur != null) return `${L("ইনকামিং", "Incoming")} · ${formatDuration(dur, lang)}`;
  return L("মিসড কল", "Missed call");
}
export const isMissedForMe = (c) => !c.outgoing && (c.my_status === "missed" || (c.status === "missed" && c.my_status !== "declined"));

/** Pick a recording format the browser supports (Chrome: webm/opus, Safari: mp4/aac). */
export function pickAudioMime(isSupported = (t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(t)) {
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4", "audio/aac"]) if (isSupported(t)) return t;
  return "";
}

/** URLs in a message become links (only http/https). */
export function linkify(text = "") {
  const out = [];
  const re = /(https?:\/\/[^\s<>"']+)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    out.push({ t: "link", v: m[1] });
    last = m.index + m[1].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

/** One-tap reactions in the message menu. */
export const QUICK_REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"];
