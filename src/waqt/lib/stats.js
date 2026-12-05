// HAFIZUL WAQT — planned vs actual: daily summary, timeline gaps, trends.
// Pure functions over hw_occurrences rows (status decided by the database and
// the user's own answers; nothing here marks an activity completed).
import { addDays, localDate, zonedDateTime } from "./activities";

export const STATUS = {
  scheduled: { bn: "নির্ধারিত", en: "Scheduled", tone: "slate" },
  upcoming: { bn: "আসন্ন", en: "Upcoming", tone: "slate" },
  active: { bn: "চলছে", en: "In progress", tone: "emerald" },
  started: { bn: "শুরু হয়েছে", en: "Started", tone: "emerald" },
  delayed: { bn: "দেরি", en: "Delayed", tone: "amber" },
  awaiting: { bn: "রিপোর্ট বাকি", en: "Awaiting report", tone: "amber" },
  completed: { bn: "সম্পন্ন", en: "Completed", tone: "green" },
  incomplete: { bn: "অসম্পূর্ণ", en: "Incomplete", tone: "orange" },
  missed: { bn: "মিস হয়েছে", en: "Missed", tone: "red" },
  unreported: { bn: "রিপোর্ট দেওয়া হয়নি", en: "Unreported", tone: "amber" },
  skipped: { bn: "বাদ দেওয়া", en: "Skipped", tone: "slate" },
};

/** What to show right now for one occurrence. */
export function liveStatus(o, now = new Date()) {
  const start = new Date(o.planned_start).getTime(), end = new Date(o.planned_end).getTime(), t = now.getTime();
  if (["completed", "incomplete", "missed", "skipped", "unreported"].includes(o.status)) return o.status;
  if (t < start) return o.status === "delayed" ? "delayed" : "upcoming";
  if (t < end) return o.status === "started" ? "active" : o.status === "delayed" ? "delayed" : "active";
  return o.status === "started" ? "awaiting" : o.status === "delayed" ? "delayed" : "awaiting";
}

const minutesOf = (o) => Math.max(0, Math.round((new Date(o.planned_end) - new Date(o.planned_start)) / 60000));

/** Numbers for one day (or any set of occurrences). */
export function summarize(occs = [], now = new Date()) {
  const s = { total: 0, completed: 0, incomplete: 0, missed: 0, skipped: 0, pending: 0, delayed: 0, started: 0, plannedMinutes: 0, actualMinutes: 0, rescheduled: 0 };
  for (const o of occs) {
    s.total++;
    s.plannedMinutes += minutesOf(o);
    if (o.rescheduled) s.rescheduled++;
    if (o.status === "completed" || o.status === "incomplete") s.actualMinutes += Number(o.actual_minutes) || 0;
    const st = liveStatus(o, now);
    if (st === "completed") s.completed++;
    else if (st === "incomplete") s.incomplete++;
    else if (st === "missed") s.missed++;
    else if (st === "skipped") s.skipped++;
    else {
      s.pending++;
      if (st === "delayed") s.delayed++;
      if (st === "active" && o.status === "started") s.started++;
    }
  }
  const counted = s.total - s.skipped;
  s.completionPct = counted > 0 ? Math.round((s.completed / counted) * 100) : 0;
  s.timePct = s.plannedMinutes > 0 ? Math.min(100, Math.round((s.actualMinutes / s.plannedMinutes) * 100)) : 0;
  return s;
}

/** The activity happening now, and the next one. */
export function currentAndNext(occs = [], now = new Date()) {
  const t = now.getTime();
  const sorted = [...occs].sort((a, b) => new Date(a.planned_start) - new Date(b.planned_start));
  const active = sorted.filter((o) => new Date(o.planned_start).getTime() <= t && new Date(o.planned_end).getTime() > t && !["skipped", "completed", "incomplete"].includes(o.status));
  const next = sorted.find((o) => new Date(o.planned_start).getTime() > t && !["skipped", "completed", "incomplete", "missed"].includes(o.status)) || null;
  return { active, next };
}

/**
 * Free (unplanned) stretches of a day between wake and sleep, at least
 * `minGap` minutes long, in the user's timezone.
 */
export function freeGaps(occs = [], { date, timeZone = "Asia/Dhaka", wake = "06:00", sleep = "23:00", minGap = 30 } = {}) {
  const dayStart = zonedDateTime(date, wake, timeZone).getTime();
  let dayEnd = zonedDateTime(date, sleep, timeZone).getTime();
  if (dayEnd <= dayStart) dayEnd += 86400000;
  const blocks = occs
    .filter((o) => o.status !== "skipped")
    .map((o) => [Math.max(dayStart, new Date(o.planned_start).getTime()), Math.min(dayEnd, new Date(o.planned_end).getTime())])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const gaps = [];
  let cursor = dayStart;
  for (const [a, b] of blocks) {
    if (a - cursor >= minGap * 60000) gaps.push({ start: new Date(cursor), end: new Date(a), minutes: Math.round((a - cursor) / 60000) });
    cursor = Math.max(cursor, b);
  }
  if (dayEnd - cursor >= minGap * 60000) gaps.push({ start: new Date(cursor), end: new Date(dayEnd), minutes: Math.round((dayEnd - cursor) / 60000) });
  return gaps;
}

/** Planned vs actual difference for one occurrence (minutes; positive = later / longer). */
export function variance(o) {
  const startDelay = o.actual_start ? Math.round((new Date(o.actual_start) - new Date(o.planned_start)) / 60000) : null;
  const durationDiff = o.actual_minutes != null ? Number(o.actual_minutes) - minutesOf(o) : null;
  return { startDelay, durationDiff };
}

/** One row per day between from and to (inclusive). */
export function dailySeries(occs = [], from, to, now = new Date()) {
  const byDay = new Map();
  for (const o of occs) {
    const k = o.occurrence_date;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(o);
  }
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const s = summarize(byDay.get(d) || [], now);
    out.push({ date: d, ...s });
  }
  return out;
}

/** Time and completion by category. */
export function byCategory(occs = [], activities = new Map(), now = new Date()) {
  const map = new Map();
  for (const o of occs) {
    const cat = activities.get(o.activity_id)?.category || "other";
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat).push(o);
  }
  return [...map.entries()].map(([category, list]) => ({ category, ...summarize(list, now) }))
    .sort((a, b) => b.plannedMinutes - a.plannedMinutes);
}

/** Per activity: how reliably it gets done. */
export function byActivity(occs = [], activities = new Map(), now = new Date()) {
  const map = new Map();
  for (const o of occs) {
    if (!map.has(o.activity_id)) map.set(o.activity_id, []);
    map.get(o.activity_id).push(o);
  }
  return [...map.entries()].map(([id, list]) => ({ id, activity: activities.get(id) || null, ...summarize(list, now) }))
    .sort((a, b) => b.total - a.total);
}

/** Days in a row (ending today or yesterday) with at least `threshold`% completed. */
export function streak(series = [], threshold = 80) {
  let n = 0;
  const days = [...series].reverse();
  let i = 0;
  if (days[0] && days[0].total && days[0].pending > 0) i = 1; // today still running: start from yesterday
  for (; i < days.length; i++) {
    const d = days[i];
    if (!d.total) continue;
    if (d.completionPct >= threshold) n++;
    else break;
  }
  return n;
}

/** Monday-free week window ending today: [from, to]. */
export function rangeFor(period, timeZone = "Asia/Dhaka", now = new Date()) {
  const today = localDate(now, timeZone);
  const span = period === "month" ? 29 : period === "week" ? 6 : 0;
  return { from: addDays(today, -span), to: today, today };
}
