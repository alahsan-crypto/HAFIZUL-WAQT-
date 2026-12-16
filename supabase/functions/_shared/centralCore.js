// Central Intelligence Engine — pure helpers shared by the Edge Functions (Deno) and unit tests (Vitest).
// No I/O here: everything takes data in and returns data, so it can be tested without a network.

/** Nodes of the live network (the admin page draws the same ids). */
export const NODES = Object.freeze([
  "admin_panel", "central_engine", "ai_bridge", "gemini_live", "gemini_api", "database", "auth", "scheduler",
  "prayer_engine", "routine_engine", "attendance_engine", "notification_queue", "push_service", "gmail",
  "voice_call", "messenger", "android_app",
]);

/** Topics the admin (text or voice) can ask the engine about. */
export const BRAIN_TOPICS = Object.freeze([
  "overview", "engines", "failures", "pending_reminders", "notifications_today", "gmail", "slow_links",
  "bridge", "incidents", "voice_calls", "routine", "policy",
]);

/** Actions an AI may propose. None runs until an admin approves it in the Intelligence Center. */
export const PROPOSABLE_ACTIONS = Object.freeze([
  "requeue_dead_letters", "release_stale_jobs", "resolve_incident", "run_health_check", "pause_notifications", "resume_notifications",
]);

/** ok / slow / failed for one measured request. */
export function traceStatus(ok, ms, slowMs = 3000) {
  if (!ok) return "failed";
  return Number(ms) > slowMs ? "slow" : "ok";
}

const round1 = (n) => (n === null || n === undefined || n === "" || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 10) / 10);

/** One trace row (the database validates it again). */
export function makeTrace(source, target, operation, ms, ok, extra = {}) {
  const { error = null, network = null, processing = null, queue = null, details = {}, slowMs = 3000, traceId = null } = extra;
  return {
    source, target, operation: String(operation).slice(0, 60), status: traceStatus(ok, ms, slowMs),
    duration_ms: round1(ms), network_ms: round1(network), processing_ms: round1(processing), queue_ms: round1(queue),
    error: error ? scrub(String(error), 300) : null, details: details && typeof details === "object" ? details : {}, trace_id: traceId,
  };
}

/** Removes emails and long token-like strings from any text that may be stored or shown. */
export function scrub(text, max = 300) {
  return String(text ?? "")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Za-z0-9_\-.]{32,}/g, "…")
    .slice(0, max);
}

/** Which node a delivered job went through (for the queue -> provider link). */
export function deliveryTarget(job, provider) {
  if (job?.kind === "hw_call") return "voice_call";
  if (job?.channel === "telegram") return "telegram";
  if (job?.channel === "email") return "gmail";
  if (job?.channel === "push") return "push_service";
  if (provider === "webpush" || provider === "fcm") return "push_service";
  return "messenger"; // in-app inbox, mirrored into the official HAFIZUL WAQT chat
}

/**
 * Admin retry policy on top of the dispatcher's own outcome: a retry waits
 * interval * backoff^(attempt-1) seconds (capped), and stops after max_attempts.
 * Deferred jobs (Gmail daily limit) keep their own wait. Returns a new update object.
 */
export function applyRetryPolicy(job, update, policy, now = new Date()) {
  const r = policy?.retry;
  if (!r || update?.status !== "retry") return update;
  if (update.attempts !== undefined) return update; // deferral without using an attempt
  const attempts = Number(job?.attempts) || 1;
  const maxAttempts = Math.max(1, Number(r.max_attempts) || 4);
  if (attempts >= maxAttempts) return { ...update, status: "failed", next_attempt_at: undefined, last_error: `${update.last_error || "failed"} (policy: ${maxAttempts} attempts)`.slice(0, 500) };
  const base = Math.max(10, Number(r.interval_seconds) || 60);
  const factor = Math.max(1, Number(r.backoff) || 1);
  const cap = Math.max(base, Number(r.max_interval_seconds) || 3600);
  const wait = Math.min(base * Math.pow(factor, attempts - 1), cap);
  const out = { ...update, next_attempt_at: new Date(now.getTime() + wait * 1000).toISOString() };
  return out;
}

/** Pick the knowledge documents that share the most words with the question (bounded size). */
export function pickKnowledge(docs = [], question = "", maxChars = 6000) {
  const words = new Set(String(question).toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 2));
  const scored = docs.map((d) => {
    const hay = `${d.title} ${d.body} ${(d.tags || []).join(" ")}`.toLowerCase();
    let s = 0; for (const w of words) if (hay.includes(w)) s++;
    if (d.slug === "ai-rules" || d.slug === "architecture") s += 100; // always included
    return { d, s };
  }).sort((a, b) => b.s - a.s);
  const out = []; let used = 0;
  for (const { d } of scored) {
    const text = `## ${d.title}\n${d.body}`;
    if (used + text.length > maxChars) continue;
    out.push(text); used += text.length;
  }
  return out.join("\n\n");
}

/** The part of the facts a topic needs (keeps prompts and voice answers short). */
export function factsForTopic(facts = {}, topic = "overview") {
  const t = BRAIN_TOPICS.includes(topic) ? topic : "overview";
  const pick = (...keys) => Object.fromEntries(keys.filter((k) => k in facts).map((k) => [k, facts[k]]));
  switch (t) {
    case "engines": return pick("local_time", "agents", "engines", "brain_enabled", "notifications_paused");
    case "failures": return pick("local_time", "last_24h_failures", "incidents_open", "dead_letters");
    case "pending_reminders": return pick("local_time", "pending_reminders");
    case "notifications_today": return pick("local_time", "today", "notifications_paused");
    case "gmail": return pick("local_time", "gmail_today");
    case "slow_links": return pick("local_time", "slow_links");
    case "bridge": return pick("local_time", "agents");
    case "incidents": return pick("local_time", "incidents_open", "incidents_24h");
    case "voice_calls": return pick("local_time", "voice_calls_24h");
    case "routine": return pick("local_time", "routine", "devices");
    case "policy": return pick("policy");
    default: return pick("local_time", "engines", "today", "gmail_today", "pending_reminders", "incidents_open", "dead_letters", "proposals_open", "slow_links", "voice_calls_24h");
  }
}

const n = (v) => (v === null || v === undefined || v === "" ? "NOT AVAILABLE" : String(v));

/** A plain, rule-based answer from the facts — used when the reasoning model is not reachable. */
export function factsSummary(facts = {}, topic = "overview", lang = "bn") {
  const bn = lang !== "en";
  const lines = [];
  const today = facts.today || {};
  const g = facts.gmail_today || {};
  const p = facts.pending_reminders || {};
  const inc = facts.incidents_open || [];
  const eng = facts.engines || {};
  const age = (at) => (at ? Math.round((Date.now() - new Date(at).getTime()) / 60000) : null);
  const engineLine = (key, label) => {
    const e = eng[key];
    if (!e) return `${label}: ${bn ? "তথ্য নেই (NOT AVAILABLE)" : "NOT AVAILABLE"}`;
    const m = age(e.at);
    return `${label}: ${e.status}${m !== null ? (bn ? `, ${m} মিনিট আগে` : `, ${m} min ago`) : ""}`;
  };
  if (topic === "engines" || topic === "overview") {
    lines.push(engineLine("scheduler", bn ? "নামাজ শিডিউলার" : "Prayer scheduler"));
    lines.push(engineLine("hw-planner", bn ? "২৪ ঘণ্টার রুটিন ইঞ্জিন" : "Routine engine"));
    lines.push(engineLine("dispatcher", bn ? "ডেলিভারি" : "Dispatcher"));
  }
  if (topic === "notifications_today" || topic === "overview") {
    lines.push(bn ? `আজ পাঠানো ${n(today.sent)}, ব্যর্থ ${n(today.failed)}, বাকি ${n(today.pending)}` : `Today sent ${n(today.sent)}, failed ${n(today.failed)}, pending ${n(today.pending)}`);
  }
  if (topic === "gmail" || topic === "overview") {
    lines.push(bn ? `Gmail আজ: পাঠানো ${n(g.sent)}, ব্যর্থ ${n(g.failed)} (দৈনিক সীমা ${n(g.daily_limit)})` : `Gmail today: sent ${n(g.sent)}, failed ${n(g.failed)} (daily limit ${n(g.daily_limit)})`);
    if (g.last_error && topic === "gmail") lines.push((bn ? "সর্বশেষ ত্রুটি: " : "Last error: ") + g.last_error);
  }
  if (topic === "pending_reminders" || topic === "overview") {
    lines.push(bn ? `সময় পেরিয়ে যাওয়া রিমাইন্ডার ${n(p.overdue_now)}, আগামী এক ঘণ্টায় ${n(p.next_hour)}` : `Overdue reminders ${n(p.overdue_now)}, next hour ${n(p.next_hour)}`);
    if (topic === "pending_reminders") for (const u of p.top_users || []) lines.push(`• ${u.user_ref}: ${u.pending}`);
  }
  if (topic === "failures") {
    const f = facts.last_24h_failures || [];
    if (!f.length) lines.push(bn ? "গত ২৪ ঘণ্টায় কোনো ডেলিভারি ব্যর্থ হয়নি।" : "No delivery failures in the last 24 hours.");
    for (const x of f.slice(0, 5)) lines.push(`• ${x.provider}/${x.channel}: ${x.count}× — ${x.error}`);
  }
  if (topic === "incidents" || topic === "failures" || topic === "overview") {
    lines.push(inc.length
      ? (bn ? `খোলা সমস্যা ${inc.length}টি: ` : `${inc.length} open incident(s): `) + inc.slice(0, 4).map((i) => i.title).join("; ")
      : (bn ? "কোনো খোলা সমস্যা নেই।" : "No open incidents."));
  }
  if (topic === "slow_links") {
    const s = facts.slow_links || [];
    lines.push(s.length ? s.map((x) => `${x.link}: p95 ${x.p95_ms} ms, ${x.failed} failed`).join("; ") : (bn ? "গত এক ঘণ্টায় ধীর বা ব্যর্থ সংযোগ নেই।" : "No slow or failing links in the last hour."));
  }
  if (topic === "voice_calls") {
    const v = facts.voice_calls_24h || {};
    lines.push(bn ? `গত ২৪ ঘণ্টায় কল ${n(v.total)}, ধরা হয়েছে ${n(v.answered)}, মিস ${n(v.missed)}, ব্যর্থ ${n(v.failed)}` : `Calls 24h ${n(v.total)}, answered ${n(v.answered)}, missed ${n(v.missed)}, failed ${n(v.failed)}`);
  }
  if (topic === "routine") {
    const r = facts.routine || {};
    lines.push(bn ? `সক্রিয় রুটিন ${n(r.active_items)}, আজকের কাজ ${n(r.occurrences_today)}` : `Active routine items ${n(r.active_items)}, today ${n(r.occurrences_today)}`);
  }
  if (topic === "bridge") {
    const a = facts.agents || {};
    for (const [id, x] of Object.entries(a)) lines.push(`${id}: ${bn ? "সর্বশেষ সফল" : "last ok"} ${n(x.last_ok)}${x.last_error ? ` — ${x.last_error}` : ""}`);
  }
  if (topic === "policy") lines.push(JSON.stringify(facts.policy || {}).slice(0, 600));
  if (topic === "overview" && facts.dead_letters) lines.push(bn ? `স্থায়ীভাবে ব্যর্থ (dead letter) ${facts.dead_letters}টি` : `${facts.dead_letters} dead letter(s)`);
  return lines.filter(Boolean).join("\n");
}

/** Guess the topic of a free-text admin question (used for the rule-based answer and the voice tool). */
export function guessTopic(question = "") {
  const q = String(question).toLowerCase();
  const has = (...w) => w.some((x) => q.includes(x));
  if (has("gmail", "জিমেইল", "ইমেইল", "email")) return "gmail";
  if (has("pending", "পেন্ডিং", "বাকি", "রিমাইন্ডার")) return "pending_reminders";
  if (has("slow", "ধীর", "latency", "দেরি")) return "slow_links";
  if (has("fail", "ব্যর্থ", "error", "ত্রুটি", "সমস্যা", "problem")) return "failures";
  if (has("incident", "unresolved", "অমীমাংসিত")) return "incidents";
  if (has("bridge", "gemini", "জেমিনি", "সংযোগ")) return "bridge";
  if (has("call", "কল")) return "voice_calls";
  if (has("routine", "রুটিন")) return "routine";
  if (has("notification", "নোটিফিকেশন", "আজ", "today")) return "notifications_today";
  if (has("engine", "ইঞ্জিন", "scheduler", "শিডিউল")) return "engines";
  return "overview";
}

/** Prompt for the reasoning model: rules, knowledge, facts and the question. */
export function brainPrompt({ question, facts, knowledge, lang = "bn" }) {
  return [
    "You are the Central Intelligence Engine of HAFIZUL WAQT (a prayer, attendance and 24-hour routine reminder platform).",
    "Answer the admin's question using ONLY the FACTS (live data from the database) and the KNOWLEDGE below.",
    "If a number is not in the facts, say NOT AVAILABLE. Never invent a status, a cause or a number.",
    "When something failed, explain the most likely cause from the facts and give 1-3 concrete next steps the admin can take in the admin panel.",
    "You cannot change anything yourself. If an action would help, say which one and that the admin can approve it in the Intelligence Center.",
    "Never output keys, tokens, emails, phone numbers or personal data. Users are referred to by user_ref only.",
    lang === "en" ? "Answer in clear English, short." : "Answer in clear, simple Bengali (প্রমিত চলিত বাংলা), short. Technical names may stay in English.",
    "", "KNOWLEDGE:", knowledge || "(none)", "", "FACTS (JSON):", JSON.stringify(facts).slice(0, 14000), "", `QUESTION: ${String(question).slice(0, 1000)}`,
  ].join("\n");
}

/** Prometheus text format -> the few series we need. */
export function parsePromMetrics(text = "") {
  const out = { cpu: {}, mem_total: null, mem_available: null, disk_size: null, disk_avail: null };
  for (const line of String(text).split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{[^}]*\})?\s+([0-9.eE+-]+|NaN)/);
    if (!m) continue;
    const [, name, labels = "", raw] = m;
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    if (name === "node_cpu_seconds_total") {
      const mode = (labels.match(/mode="([^"]+)"/) || [])[1];
      if (mode) out.cpu[mode] = (out.cpu[mode] || 0) + v;
    } else if (name === "node_memory_MemTotal_bytes") out.mem_total = v;
    else if (name === "node_memory_MemAvailable_bytes") out.mem_available = v;
    else if (name === "node_filesystem_size_bytes" && /mountpoint="\/data"/.test(labels)) out.disk_size = v;
    else if (name === "node_filesystem_avail_bytes" && /mountpoint="\/data"/.test(labels)) out.disk_avail = v;
  }
  return out;
}

/** CPU % needs two samples (counters); memory/disk % need one. Missing -> null (NOT AVAILABLE). */
export function hostMetrics(prev, cur) {
  const total = (c) => Object.values(c || {}).reduce((a, b) => a + b, 0);
  let cpu = null;
  if (prev?.cpu && cur?.cpu && Object.keys(cur.cpu).length) {
    const dt = total(cur.cpu) - total(prev.cpu);
    const di = (cur.cpu.idle || 0) - (prev.cpu.idle || 0) + ((cur.cpu.iowait || 0) - (prev.cpu.iowait || 0));
    if (dt > 0) cpu = Math.round(Math.min(100, Math.max(0, (1 - di / dt) * 100)) * 10) / 10;
  }
  const mem = cur?.mem_total && cur?.mem_available !== null ? Math.round((1 - cur.mem_available / cur.mem_total) * 1000) / 10 : null;
  const disk = cur?.disk_size && cur?.disk_avail !== null ? Math.round((1 - cur.disk_avail / cur.disk_size) * 1000) / 10 : null;
  return { cpu_pct: cpu, memory_pct: mem, disk_pct: disk };
}
