// =====================================================================
// HAFIZUL WAQT — personal activity reminders (pure JavaScript).
// Shared by the dispatcher, the activity-action function and the tests.
// The planner itself runs in Postgres (hw_plan); this file decides, at send
// time, whether a reminder still makes sense and what it says.
// =====================================================================

export const HW_BRAND = "HAFIZUL WAQT";
export const HW_BRAND_AR = "حَافِظُ الْوَقْتِ";

export const HW_KINDS = ["hw_before", "hw_start", "hw_start_followup", "hw_snooze", "hw_progress", "hw_end", "hw_end_followup", "hw_summary", "hw_test", "hw_call"];

/** A reminder older than this (minutes) is skipped instead of arriving late. */
export const HW_STALE_MINUTES = {
  hw_before: 4, hw_start: 15, hw_start_followup: 10, hw_snooze: 10, hw_progress: 10, hw_end: 60, hw_end_followup: 90, hw_summary: 6 * 60, hw_test: 30,
  // Voice call: a task call rings at start - 1 min, a prayer call 15 min before the prayer;
  // after 3 minutes it is not rung any more (hw_voice_ring decides the same).
  hw_call: 3,
};

/** Push button → what it does. */
export const HW_ACTIONS = {
  hw_started: "started", hw_not_started: "not_started", hw_later: "later", hw_skip: "skip", hw_done: "done", hw_not_done: "not_done",
};
export const HW_TOKEN_ACTIONS = Object.values(HW_ACTIONS);

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
export const bnNum = (v) => String(v).replace(/\d/g, (d) => BN_DIGITS[d]);
const num = (v, lang) => (lang === "bn" ? bnNum(v) : String(v));

/** "7:00 AM" / "সকাল ৭:০০" in the activity's timezone. */
export function hwClock(iso, timeZone = "Asia/Dhaka", lang = "bn") {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

/** "1h 30m" / "১ ঘণ্টা ৩০ মিনিট". */
export function hwDuration(minutes, lang = "bn") {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60), r = m % 60;
  if (lang === "bn") return [h ? `${bnNum(h)} ঘণ্টা` : "", r || !h ? `${bnNum(r)} মিনিট` : ""].filter(Boolean).join(" ");
  return [h ? `${h}h` : "", r || !h ? `${r}m` : ""].filter(Boolean).join(" ");
}

const T = {
  bn: {
    before30: (a) => [`${a.title}-এর সময় ঘনিয়ে আসছে`, `${a.time}-এ ${a.title} শুরু — আর ${a.m} মিনিট বাকি। এখন থেকেই প্রস্তুতি নিন।`],
    before15: (a) => [`${a.title}-এর জন্য প্রস্তুত হোন`, `আর ${a.m} মিনিট পর (${a.time}) ${a.title} শুরু হবে। যা লাগবে গুছিয়ে নিন।`],
    before10: (a) => [`${a.title} শীঘ্রই শুরু`, `আর মাত্র ${a.m} মিনিট (${a.time})। হাতের কাজটা শেষ করে ফেলুন।`],
    before5: (a) => [`${a.m} মিনিট পর ${a.title}`, `${a.time}-এ শুরু। এখনই জায়গায় বসে পড়ুন — সময় আমানত।`],
    before1: (a) => [`এক মিনিট পর ${a.title}`, `এক মিনিট পর (${a.time}) আপনার ${a.title} শুরু হবে। আপনি কি প্রস্তুত?`],
    progress: (a) => [`${a.title} কেমন চলছে?`, `${a.title} শুরু হয়ে ${a.m} মিনিট পেরিয়েছে। কাজ কেমন এগোচ্ছে? মনোযোগ ধরে রাখুন — বাকি সময়টুকুও কাজে লাগান।`],
    start: (a) => [`এখন ${a.title}-এর সময়`, `এখন ${a.time}। আপনার ${a.title} শুরু হয়েছে। আপনি কি এখন এটি করছেন?`],
    followup: (a) => [`${a.title} কি শুরু করেছেন?`, `${a.title} শুরু হওয়ার ${a.m} মিনিট পেরিয়ে গেছে। সময় নষ্ট করবেন না — এখনই শুরু করুন।`],
    followupLate: (a) => [`এখনো ${a.title} শুরু হয়নি`, `আপনি বলেছিলেন এখনো শুরু করেননি। ${a.m} মিনিট চলে গেছে — বাকি সময়টুকু কাজে লাগান।`],
    snooze: (a) => [`আবার মনে করাচ্ছি: ${a.title}`, `আপনি পরে মনে করাতে বলেছিলেন। ${a.title} (${a.time}) এখন শুরু করবেন?`],
    end: (a) => [`${a.title} কি সম্পন্ন হয়েছে?`, `${a.end}-এ আপনার ${a.title} শেষ হয়েছে। কেমন হলো জানান: কী করলেন, কত সময় দিলেন, কী শিখলেন।`],
    endFollow: (a) => [`${a.title}-এর রিপোর্ট দিন`, `এখনো রিপোর্ট দেননি। ৩০ সেকেন্ডেই দেওয়া যায় — আপনার অগ্রগতি সঠিক থাকবে।`],
    important: "গুরুত্বপূর্ণ: ",
    going: "ভালো চলছে", started: "হ্যাঁ, শুরু করেছি", notStarted: "শুরু করিনি", later: "পরে মনে করান", report: "রিপোর্ট লিখুন", done: "সম্পন্ন", notDone: "সম্পন্ন হয়নি", open: "খুলুন",
    summaryTitle: (a) => `আজকের হিসাব: ${a.done}/${a.total} সম্পন্ন (${a.pct}%)`,
    summaryBody: (a) => `সম্পন্ন ${a.done} · মিস ${a.missed} · বাকি ${a.pending} · প্রোডাক্টিভ সময় ${a.actual} (পরিকল্পনা ${a.planned})। দিনের পর্যালোচনা করে আগামীকালের প্রস্তুতি নিন।`,
    summaryEmpty: ["আজকের হিসাব", "আজ কোনো কাজ নির্ধারিত ছিল না। আগামীকালের সময়সূচি সাজিয়ে নিন।"],
    test: (a) => ["হাফিজুল ওয়াক্ত: পরীক্ষামূলক নোটিফিকেশন", `এটি দেখতে পেলে এই ডিভাইসে আসল নোটিফিকেশন কাজ করছে। পাঠানো হয়েছে ${a.time}-এ।`],
  },
  en: {
    before30: (a) => [`Your ${a.title} time is approaching`, `${a.title} starts at ${a.time} — in ${a.m} minutes. Start getting ready.`],
    before15: (a) => [`Get ready for ${a.title}`, `${a.title} starts in ${a.m} minutes at ${a.time}. Gather what you need.`],
    before10: (a) => [`${a.title} starts soon`, `Only ${a.m} minutes left (${a.time}). Wrap up what you are doing.`],
    before5: (a) => [`${a.title} starts in ${a.m} minutes`, `It begins at ${a.time}. Take your place now.`],
    before1: (a) => [`${a.title} starts in one minute`, `Your ${a.title} starts in one minute (${a.time}). Are you ready?`],
    progress: (a) => [`How is ${a.title} going?`, `${a.title} started ${a.m} minutes ago. How is it going? Stay focused and use the time that is left.`],
    start: (a) => [`It is time for ${a.title}`, `It's ${a.time}. Your ${a.title} session has started. Are you doing it now?`],
    followup: (a) => [`Have you started ${a.title}?`, `${a.title} began ${a.m} minutes ago. Don't let the time slip away — start now.`],
    followupLate: (a) => [`${a.title} has not started yet`, `You said you had not started. ${a.m} minutes have passed — use the time that is left.`],
    snooze: (a) => [`Reminder: ${a.title}`, `You asked to be reminded. ${a.title} was planned for ${a.time}. Start now?`],
    end: (a) => [`Did you complete ${a.title}?`, `Your ${a.title} session ended at ${a.end}. Tell us how it went: what you did, how long, what you learned.`],
    endFollow: (a) => [`Report your ${a.title} session`, `You haven't reported yet. It takes 30 seconds and keeps your progress accurate.`],
    important: "Important: ",
    going: "Going well", started: "Yes, started", notStarted: "Not started", later: "Remind me later", report: "Write report", done: "Completed", notDone: "Not completed", open: "Open",
    summaryTitle: (a) => `Your day: ${a.done} of ${a.total} done (${a.pct}%)`,
    summaryBody: (a) => `Completed ${a.done} · Missed ${a.missed} · Pending ${a.pending} · Productive time ${a.actual} of ${a.planned} planned. Review your day and prepare for tomorrow.`,
    summaryEmpty: ["Your day", "Nothing was scheduled today. Plan tomorrow's schedule."],
    test: (a) => ["HAFIZUL WAQT test notification", `If you can see this, real notifications work on this device. Sent at ${a.time}.`],
  },
};

const beforeKey = (m) => (m >= 30 ? "before30" : m >= 15 ? "before15" : m >= 10 ? "before10" : m >= 2 ? "before5" : "before1");

/** Day numbers for the summary (only the user's own answers count as done). */
export function summarizeDay(occurrences = [], now = new Date()) {
  const out = { total: 0, done: 0, missed: 0, pending: 0, incomplete: 0, skipped: 0, plannedMinutes: 0, actualMinutes: 0 };
  for (const o of occurrences) {
    out.total++;
    const planned = Math.max(0, Math.round((new Date(o.planned_end) - new Date(o.planned_start)) / 60000));
    out.plannedMinutes += planned;
    if (o.status === "completed") { out.done++; out.actualMinutes += Number(o.actual_minutes) || 0; }
    else if (o.status === "incomplete") { out.incomplete++; out.actualMinutes += Number(o.actual_minutes) || 0; }
    else if (o.status === "missed") out.missed++;
    else if (o.status === "skipped") out.skipped++;
    else if (o.status === "unreported") out.pending++;
    else if (new Date(o.planned_end) < now && !["started"].includes(o.status)) out.missed++;
    else out.pending++;
  }
  out.pct = out.total ? Math.round((out.done / out.total) * 100) : 0;
  return out;
}

/**
 * Title, body, buttons and device behaviour for one reminder.
 * `urls` holds the check-in links; `tokens` the signed one-tap answers.
 */
export function renderWaqtMessage(job, { summary = null, occurrence = null, urls = {}, now = new Date() } = {}) {
  const p = job.payload || {};
  const lang = p.language === "en" ? "en" : "bn";
  const L = T[lang];
  const tz = p.timezone || "Asia/Dhaka";
  const a = {
    title: String(p.title || "").slice(0, 200), time: hwClock(p.planned_start, tz, lang), end: hwClock(p.planned_end, tz, lang),
    m: num(Math.max(0, Number(p.minutes) || 0), lang),
  };
  const important = ["high", "critical"].includes(p.priority) ? L.important : "";
  let title = "", body = "", inbox = [], pushActions = [], loud = false;
  const checkin = urls.checkin || (p.occurrence_id ? `/routine/checkin/${p.occurrence_id}` : "/routine");
  switch (job.kind) {
    case "hw_before": {
      [title, body] = L[beforeKey(Number(p.minutes) || 0)](a);
      inbox = [{ label: L.open, url: checkin }];
      break;
    }
    case "hw_start": {
      [title, body] = L.start(a);
      loud = true;
      pushActions = [{ action: "hw_started", title: L.started }, { action: "hw_later", title: L.later }];
      inbox = [
        { label: L.started, url: `${checkin}?a=started`, kind: "started" },
        { label: L.notStarted, url: `${checkin}?a=not_started`, kind: "not_started" },
        { label: L.later, url: `${checkin}?a=later`, kind: "later" },
      ];
      break;
    }
    case "hw_start_followup":
    case "hw_snooze": {
      [title, body] = job.kind === "hw_snooze" ? L.snooze(a) : (occurrence?.start_response === "not_started" ? L.followupLate(a) : L.followup(a));
      loud = true;
      pushActions = [{ action: "hw_started", title: L.started }, { action: "hw_later", title: L.later }];
      inbox = [
        { label: L.started, url: `${checkin}?a=started`, kind: "started" },
        { label: L.later, url: `${checkin}?a=later`, kind: "later" },
      ];
      break;
    }
    case "hw_progress": {
      [title, body] = L.progress(a);
      inbox = [
        { label: L.going, url: checkin },
        { label: L.report, url: `${checkin}?step=report`, kind: "report" },
      ];
      break;
    }
    case "hw_end":
    case "hw_end_followup": {
      [title, body] = job.kind === "hw_end" ? L.end(a) : L.endFollow(a);
      loud = job.kind === "hw_end";
      pushActions = [{ action: "hw_report", title: L.report }, { action: "hw_not_done", title: L.notDone }];
      inbox = [
        { label: L.report, url: `${checkin}?step=report`, kind: "report" },
        { label: L.done, url: `${checkin}?a=done`, kind: "done" },
        { label: L.notDone, url: `${checkin}?a=not_done`, kind: "not_done" },
      ];
      break;
    }
    case "hw_summary": {
      const s = summary || summarizeDay([], now);
      if (!s.total) [title, body] = L.summaryEmpty;
      else {
        const args = { done: num(s.done, lang), total: num(s.total, lang), pct: num(s.pct, lang), missed: num(s.missed, lang), pending: num(s.pending + s.incomplete, lang), actual: hwDuration(s.actualMinutes, lang), planned: hwDuration(s.plannedMinutes, lang) };
        title = L.summaryTitle(args); body = L.summaryBody(args);
      }
      inbox = [{ label: lang === "en" ? "Open my day" : "আজকের টাইমলাইন", url: `/routine/timeline?date=${p.date || ""}` }];
      return { title, body, link: `/routine/timeline?date=${p.date || ""}`, inbox, push: { actions: [], loud: false } };
    }
    case "hw_test": {
      [title, body] = L.test({ time: hwClock(now.toISOString(), tz, lang) });
      return { title, body, link: "/routine/settings", inbox: [], push: { actions: [], loud: true } };
    }
    default:
      return null;
  }
  return { title: `${important}${title}`, body, link: checkin, inbox, push: { actions: pushActions, loud } };
}

/** Device behaviour for a push (vibration pattern, sound, sticky). */
export function hwPushOptions(job, msg) {
  const p = job.payload || {};
  const loud = Boolean(msg?.push?.loud) || ["high", "critical"].includes(p.priority);
  const vibrateOn = p.vibrate !== false;
  return {
    requireInteraction: loud,
    silent: p.sound === false,
    vibrate: vibrateOn ? (loud ? [500, 200, 500, 200, 900] : [250, 120, 250]) : undefined,
    tag: p.occurrence_id ? `hw:${p.occurrence_id}` : (job.kind === "hw_summary" ? `hw:summary:${p.date}` : `hw:${job.id || job.idempotency_key}`),
  };
}

const FINAL = ["completed", "incomplete", "skipped"];

/**
 * Reason to drop a claimed reminder at send time, or null to send it.
 * Answers, edits, pauses and moves made after planning are respected here.
 */
export function hwSkipReason(job, { activity = null, occurrence = null, hasFeedback = false } = {}) {
  if (!HW_KINDS.includes(job.kind) || job.kind === "hw_test" || job.kind === "hw_summary") return null;
  const p = job.payload || {};
  // Prayer calls have no activity: hw_voice_ring checks the switch, the admin pause and the tracker.
  if (job.kind === "hw_call" && (p.call_kind === "prayer" || p.call_kind === "assistant")) return null;
  if (!activity) return "activity deleted";
  if (activity.status !== "active") return "activity paused";
  if (!occurrence) return "activity day removed";
  if (Number(p.version) !== Number(activity.version) && job.kind !== "hw_snooze") return "activity changed";
  if (occurrence.status === "skipped") return "user skipped this day";
  const moved = p.planned_start && Math.abs(new Date(p.planned_start).getTime() - new Date(occurrence.planned_start).getTime()) > 60000;
  switch (job.kind) {
    case "hw_before":
    case "hw_start":
    case "hw_call":
      if (moved) return "activity moved to a new time";
      if (occurrence.start_response) return "user already answered";
      if (occurrence.status !== "scheduled") return "activity no longer waiting";
      return null;
    case "hw_start_followup":
      if (moved) return "activity moved to a new time";
      if (["started", "later"].includes(occurrence.start_response)) return "user already answered";
      if (FINAL.includes(occurrence.status) || occurrence.status === "missed") return "activity closed";
      return null;
    case "hw_snooze":
      if (occurrence.start_response === "started") return "user started the activity";
      if (FINAL.includes(occurrence.status)) return "activity closed";
      if (occurrence.snooze_until && Math.abs(new Date(occurrence.snooze_until).getTime() - new Date(job.scheduled_at).getTime()) > 60000) return "a newer snooze replaced this one";
      return null;
    case "hw_progress":
      if (moved) return "activity moved to a new time";
      if (occurrence.start_response !== "started" && occurrence.status !== "started") return "activity not started";
      if (hasFeedback || FINAL.includes(occurrence.status)) return "user already reported";
      return null;
    case "hw_end":
    case "hw_end_followup":
      if (moved) return "activity moved to a new time";
      if (hasFeedback || FINAL.includes(occurrence.status)) return "user already reported";
      return null;
    default:
      return null;
  }
}

/** Voice call job (hw_call): the text kept in the dispatcher log. The chat notices come from the database. */
export function renderAiCall(p = {}) {
  const lang = p.language === "en" ? "en" : "bn";
  const title = String(p.title || "").slice(0, 200);
  const link = p.call_id ? `/call/ai/${p.call_id}` : "/routine";
  if (p.call_kind === "assistant") {
    return {
      title: "📞 HAFIZUL WAQT",
      body: lang === "en" ? "Calling you back, as you asked." : "আপনার অনুরোধ করা কল — আবার কল করছি।",
      link,
    };
  }
  if (p.call_kind === "prayer") {
    const m = Math.max(1, Number(p.minutes_before) || 15);
    return {
      title: "📞 HAFIZUL WAQT",
      body: lang === "en" ? `Voice call: ${title} begins in ${m} minutes.` : `ভয়েস কল: ${num(m, lang)} মিনিট পর ${title}-এর ওয়াক্ত।`,
      link,
    };
  }
  const body = taskCallBody(p.title ? title : title, taskCallOffset(p), lang);
  return {
    title: "📞 HAFIZUL WAQT",
    body,
    link,
  };
}

// ---------- signed one-tap answers (push buttons, email links) ----------
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

export async function signActivityToken({ u, o, a, e }, secret) {
  return hmac(secret, `hw|${u}|${o}|${a}|${e}`);
}

/** Token fields { u, o, a, e, s } for one user, one activity day and one answer. */
export async function makeActivityToken({ userId, occurrenceId, action, expiresAt }, secret) {
  const fields = { u: String(userId), o: String(occurrenceId), a: String(action), e: String(Math.floor(expiresAt.getTime() / 1000)) };
  return { ...fields, s: await signActivityToken(fields, secret) };
}

export async function verifyActivityToken(fields, secret, now = new Date()) {
  if (!fields || !secret || !fields.u || !fields.o || !fields.s) return false;
  if (!HW_TOKEN_ACTIONS.includes(fields.a)) return false;
  if (!(Number(fields.e) * 1000 > now.getTime())) return false;
  const want = await signActivityToken(fields, secret);
  const got = String(fields.s);
  if (want.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** What the device shows after a one-tap answer. */
export function hwActionReply(action, lang = "bn", title = "") {
  const t = title ? (lang === "en" ? ` (${title})` : ` (${title})`) : "";
  const bn = {
    started: ["মাশাআল্লাহ, শুরু করেছেন", `শুরুর সময় সংরক্ষিত হয়েছে${t}। শেষে আপনার কাছে রিপোর্ট চাওয়া হবে।`],
    not_started: ["ঠিক আছে, সংরক্ষিত", `এখনো শুরু হয়নি বলে লেখা হলো${t}। একটু পর আবার মনে করাব।`],
    later: ["পরে মনে করাব", `কিছুক্ষণ পর আবার জানাব${t}।`],
    skip: ["আজ বাদ দেওয়া হলো", `আজকের জন্য এই কাজের রিমাইন্ডার বন্ধ${t}।`],
    done: ["আলহামদুলিল্লাহ, সম্পন্ন", `সম্পন্ন হিসেবে সংরক্ষিত${t}। বিস্তারিত রিপোর্ট অ্যাপে যোগ করতে পারেন।`],
    not_done: ["সংরক্ষিত", `সম্পন্ন হয়নি বলে লেখা হলো${t}। পরের বার ইনশাআল্লাহ।`],
  };
  const en = {
    started: ["Great, you started", `Start time saved${t}. You'll be asked for a report at the end.`],
    not_started: ["Saved", `Marked as not started yet${t}. We'll remind you again shortly.`],
    later: ["We'll remind you later", `You'll get another reminder soon${t}.`],
    skip: ["Skipped for today", `No more reminders for this activity today${t}.`],
    done: ["Completed", `Saved as completed${t}. You can add details in the app.`],
    not_done: ["Saved", `Marked as not completed${t}. Next time, in sha Allah.`],
  };
  const [head, body] = (lang === "en" ? en : bn)[action] || (lang === "en" ? ["Saved", ""] : ["সংরক্ষিত", ""]);
  return { title: head, message: body };
}

// ---------- task AI call timing (custom call times) ----------
const STAGE_DEFAULT_OFFSETS = [-5, -2, 5, 20];
const EN_WORDS = { 1: "one", 2: "two", 3: "three", 5: "five", 10: "ten", 15: "fifteen", 20: "twenty", 30: "thirty" };
const BN_WORDS = { 5: "পাঁচ", 10: "দশ", 15: "পনেরো", 20: "বিশ", 30: "ত্রিশ" };

/**
 * Minutes from the task start to this call (negative = before). Users choose their own call times, so the
 * stage number alone no longer says "5 minutes before"; the planned start and the call's time do.
 */
export function taskCallOffset(p = {}) {
  if (p.offset_minutes !== undefined && p.offset_minutes !== null && Number.isFinite(Number(p.offset_minutes))) return Math.round(Number(p.offset_minutes));
  const ps = Date.parse(p.planned_start || ""), at = Date.parse(p.scheduled_at || "");
  if (Number.isFinite(ps) && Number.isFinite(at)) return Math.round((at - ps) / 60000);
  return STAGE_DEFAULT_OFFSETS[Math.min(3, Math.max(0, Number(p.call_stage) || 0))];
}

/** Notification text for a task AI call at `offset` minutes from the start. */
export function taskCallBody(title, offset, lang) {
  const m = Math.abs(Math.round(Number(offset) || 0));
  if (offset < 0) {
    return lang === "en" ? `Voice call: "${title}" starts in about ${EN_WORDS[m] || m} minutes.`.replace("about one minutes", "about one minute")
      : `ভয়েস কল: "${title}" প্রায় ${num(m, lang)} মিনিট পর শুরু।`;
  }
  if (offset === 0) return lang === "en" ? `Voice call: "${title}" starts now.` : `ভয়েস কল: "${title}" এখন শুরু।`;
  if (m <= 10) {
    return lang === "en" ? `Check-in call: "${title}" was scheduled to start ${EN_WORDS[m] || m} minute${m === 1 ? "" : "s"} ago.`
      : `খোঁজের কল: "${title}" ${BN_WORDS[m] || num(m, lang)} মিনিট আগে শুরু হওয়ার কথা ছিল।`;
  }
  return lang === "en" ? `Follow-up call: "${title}" was scheduled to start ${EN_WORDS[m] || m} minutes ago.`
    : `ফলো-আপ কল: "${title}" ${BN_WORDS[m] || num(m, lang)} মিনিট আগে শুরু হওয়ার কথা ছিল।`;
}
