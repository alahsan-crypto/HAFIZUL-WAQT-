// Health scores for the Admin Monitoring Center. Pure functions (unit-tested), fed only by measured data.
// A score is null ("NOT AVAILABLE") when there is not enough data to judge, never a guess.
//
// Score (0-100) = success part (0-70) + speed part (0-20) + incident part (0-10)
//   success part: 70 x success rate over the window (needs at least MIN_SAMPLES attempts)
//   speed part:   20 when the measured latency is at or under `goodMs`, falling linearly to 0 at `badMs`
//   incident part: 10 with no open incident, 5 with a warning, 0 with a critical one
// Grades: 90+ excellent, 75+ good, 50+ degraded, else critical.

export const MIN_SAMPLES = 3;

export function speedPoints(ms, goodMs, badMs) {
  if (ms == null || !Number.isFinite(Number(ms))) return null;
  const v = Number(ms);
  if (v <= goodMs) return 20;
  if (v >= badMs) return 0;
  return Math.round((20 * (badMs - v)) / (badMs - goodMs));
}

export function incidentPoints(incidents, service) {
  const open = (incidents || []).filter((i) => i.service === service && i.status !== "resolved");
  if (open.some((i) => i.severity === "critical")) return 0;
  if (open.length) return 5;
  return 10;
}

export function score({ ok, total, latencyMs, goodMs = 1000, badMs = 10000, incidents = [], service }) {
  if (!Number.isFinite(total) || total < MIN_SAMPLES) return null;
  const rate = Math.max(0, Math.min(1, (ok || 0) / total));
  const speed = speedPoints(latencyMs, goodMs, badMs);
  // Unknown latency: score on the other two parts and scale to 100.
  const raw = speed == null ? ((70 * rate + incidentPoints(incidents, service)) * 100) / 80 : 70 * rate + speed + incidentPoints(incidents, service);
  return Math.round(Math.max(0, Math.min(100, raw)));
}

export function grade(s) {
  if (s == null) return "na";
  if (s >= 90) return "excellent";
  if (s >= 75) return "good";
  if (s >= 50) return "degraded";
  return "critical";
}

/** One row per service from an ops_monitor_snapshot result. */
export function serviceScores(snap) {
  if (!snap) return [];
  const n = snap.notifications || {}, m = snap.messaging || {}, c = snap.calls || {}, inc = snap.incidents || [];
  const attempted = (n.sent || 0) + (n.failed || 0);
  const pushAttempts = (n.push_sent || 0) + Math.max(0, (n.failed || 0));
  const calls = (c.completed || 0) + (c.failed || 0) + (c.missed || 0) + (c.declined || 0);
  return [
    { key: "notifications", score: score({ ok: n.sent, total: attempted, latencyMs: n.p95_dispatch_ms, goodMs: 5000, badMs: 60000, incidents: inc, service: "notifications" }), basis: `${n.sent || 0}/${attempted}` },
    { key: "push", score: score({ ok: n.push_receipts, total: n.push_sent, latencyMs: n.avg_device_ms, goodMs: 3000, badMs: 30000, incidents: inc, service: "push" }), basis: `${n.push_receipts || 0}/${n.push_sent || 0}` },
    { key: "messaging", score: score({ ok: (m.messages || 0) - (m.chat_push_failed || 0), total: m.messages, latencyMs: null, incidents: inc, service: "messaging" }), basis: `${m.messages || 0}` },
    { key: "calls", score: score({ ok: (c.completed || 0) + (c.declined || 0), total: calls, latencyMs: c.avg_connect_ms, goodMs: 8000, badMs: 45000, incidents: inc, service: "calls" }), basis: `${(c.completed || 0) + (c.declined || 0)}/${calls}` },
    { key: "scheduler", score: schedulerScore(snap), basis: "heartbeat" },
  ].map((r) => ({ ...r, grade: grade(r.score), pushAttempts }));
}

/** Scheduler: heartbeat age is the measurement (runs every 10 min; dispatcher every 10 s). */
export function schedulerScore(snap, now = Date.now()) {
  const hb = snap?.scheduler?.heartbeat || {};
  const ages = ["scheduler", "dispatcher"].map((k) => (hb[k]?.at ? (now - new Date(hb[k].at).getTime()) / 60000 : null));
  if (ages.every((a) => a == null)) return null;
  const [sched, disp] = ages;
  let s = 100;
  if (sched == null || sched > 25) s -= 50; else if (sched > 12) s -= 20;
  if (disp == null || disp > 5) s -= 40; else if (disp > 1.5) s -= 15;
  s -= 10 - incidentPoints(snap.incidents, "scheduler");
  return Math.max(0, s);
}

export const pct = (a, b) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);
export const msText = (v) => (v == null ? null : v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${Math.round(v)} ms`);
