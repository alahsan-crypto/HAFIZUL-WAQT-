/* eslint-disable react/prop-types */
// Super admin → "অপারেশন সেন্টার" (Ops center): the live health of HAFIZUL WAQT and AL AHSAN MESSAGE.
// Every number comes from public.ops_monitor_snapshot (measured from the real tables), the ops-health
// probes (real requests every minute) or this browser's own measurements (API and Realtime round-trip).
// Anything that cannot be measured shows "NOT AVAILABLE"; nothing is estimated or invented.
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { FiAlertTriangle, FiCheckCircle, FiRefreshCw, FiPlay } from "react-icons/fi";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Spinner } from "../components/ui";
import { msText, pct, serviceScores } from "./opsHealth";

const WINDOWS = [[5, "৫ মিনিট", "5 min"], [15, "১৫ মিনিট", "15 min"], [60, "১ ঘণ্টা", "1 hour"], [1440, "২৪ ঘণ্টা", "24 hours"], [10080, "৭ দিন", "7 days"]];
const NA = "NOT AVAILABLE";
const GRADE = {
  excellent: ["চমৎকার", "Excellent", "bg-emerald-600"], good: ["ভালো", "Good", "bg-green-500"],
  degraded: ["দুর্বল", "Degraded", "bg-amber-500"], critical: ["সংকটজনক", "Critical", "bg-red-600"], na: ["তথ্য নেই", "No data", "bg-slate-400"],
};
const SERVICE = { notifications: ["নোটিফিকেশন কিউ", "Notification queue"], push: ["ফোনে পৌঁছানো", "Push delivery"], messaging: ["মেসেজিং", "Messaging"], calls: ["কল", "Calls"], scheduler: ["শিডিউলার", "Scheduler"] };
const SEV = { critical: "border-red-500 bg-red-50 dark:bg-red-950/40", warning: "border-amber-500 bg-amber-50 dark:bg-amber-950/40", info: "border-sky-500 bg-sky-50 dark:bg-sky-950/40" };
const when = (d) => (d ? new Date(d).toLocaleString() : "—");
const ago = (d) => {
  if (!d) return NA;
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : s < 172800 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
};
const show = (v, suffix = "") => (v == null || Number.isNaN(v) ? NA : `${typeof v === "number" ? v.toLocaleString() : v}${suffix}`);

function Metric({ label, value, sub, warn }) {
  const na = value === NA;
  return (
    <div className={`rounded-xl border p-3 ${warn ? "border-amber-400" : "border-gray-200 dark:border-slate-700"}`}>
      <p className="text-xs text-gray-500 dark:text-slate-400">{label}</p>
      <p className={`mt-0.5 font-bold tabular-nums ${na ? "text-xs text-gray-400" : "text-xl"}`}>{value}</p>
      {sub && <p className="text-[11px] text-gray-500 dark:text-slate-400">{sub}</p>}
    </div>
  );
}
const Section = ({ title, children, right }) => (
  <Card className="!p-4">
    <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-semibold">{title}</h3>{right}</div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{children}</div>
  </Card>
);

/** This browser's own measurements: API round-trip (RPC) and Realtime broadcast echo. */
function useClientProbes(supabase) {
  const [m, setM] = useState({ api: null, realtime: null, realtimeState: "connecting" });
  useEffect(() => {
    let alive = true;
    const ch = supabase.channel(`ops-echo-${Math.random().toString(36).slice(2)}`, { config: { broadcast: { self: true, ack: false } } });
    const sentAt = new Map();
    ch.on("broadcast", { event: "ping" }, ({ payload }) => {
      const t0 = sentAt.get(payload?.id);
      if (t0 && alive) setM((x) => ({ ...x, realtime: Math.round(performance.now() - t0), realtimeState: "ok" }));
      sentAt.delete(payload?.id);
    }).subscribe((status) => { if (alive) setM((x) => ({ ...x, realtimeState: status === "SUBSCRIBED" ? "ok" : status.toLowerCase() })); });
    const tick = async () => {
      const id = Math.random().toString(36).slice(2);
      sentAt.set(id, performance.now());
      ch.send({ type: "broadcast", event: "ping", payload: { id } }).catch(() => {});
      const t0 = performance.now();
      const { error } = await supabase.rpc("ops_monitor_snapshot", { _minutes: 5 }).then((r) => r, (e) => ({ error: e }));
      if (alive) setM((x) => ({ ...x, api: error ? null : Math.round(performance.now() - t0) }));
    };
    const first = setTimeout(tick, 1500);
    const timer = setInterval(tick, 30000);
    return () => { alive = false; clearTimeout(first); clearInterval(timer); supabase.removeChannel(ch); };
  }, [supabase]);
  return m;
}

export default function OpsCenter() {
  const { supabase, lang } = useNamaz();
  const L = (bn, en) => (lang === "bn" ? bn : en);
  const [minutes, setMinutes] = useState(60);
  const [snap, setSnap] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [notes, setNotes] = useState({});
  const client = useClientProbes(supabase);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const { data, error: e } = await supabase.rpc("ops_monitor_snapshot", { _minutes: minutes });
    busy.current = false;
    setLoading(false);
    if (e) { setError(e.message); return; }
    setError(""); setSnap(data);
  }, [supabase, minutes]);

  useEffect(() => { setLoading(true); load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  // New/changed incidents arrive instantly.
  useEffect(() => {
    const ch = supabase.channel("ops-incidents").on("postgres_changes", { event: "*", schema: "public", table: "ops_incidents" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, load]);

  const runProbes = async () => {
    setProbing(true);
    const { error: e } = await supabase.functions.invoke("ops-health", { body: {} });
    setProbing(false);
    if (e) toast.error(L("প্রোব চালানো যায়নি: ", "Probes failed: ") + e.message); else { toast.success(L("প্রোব সম্পন্ন", "Probes done")); load(); }
  };
  const act = async (id, action) => {
    const { error: e } = await supabase.rpc("ops_incident_update", { _id: id, _action: action, _note: notes[id] || null });
    if (e) toast.error(e.message); else load();
  };

  if (loading && !snap) return <div className="p-8 text-center"><Spinner /></div>;
  if (error && !snap) return <Card><p className="text-red-600">{error}</p></Card>;
  const n = snap.notifications || {}, d = snap.devices || {}, m = snap.messaging || {}, c = snap.calls || {}, s = snap.scheduler || {};
  const probes = snap.probes || {};
  const scores = serviceScores(snap);
  const openInc = (snap.incidents || []).filter((i) => i.status !== "resolved");
  const attempted = (n.sent || 0) + (n.failed || 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold">{L("অপারেশন সেন্টার", "Operations center")}</h2>
          <p className="text-xs text-gray-500">{L("HAFIZUL WAQT ও AL AHSAN MESSAGE — বাস্তব মাপা তথ্য, প্রতি ১০ সেকেন্ডে হালনাগাদ", "HAFIZUL WAQT & AL AHSAN MESSAGE — measured data, refreshed every 10 s")} · {when(snap.generated_at)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {WINDOWS.map(([v, bn, en]) => (
            <button key={v} type="button" onClick={() => setMinutes(v)} className={`rounded-lg px-2.5 py-1 text-xs ${minutes === v ? "bg-primary text-white" : "bg-white dark:bg-slate-800"}`}>{L(bn, en)}</button>
          ))}
          <Button variant="ghost" onClick={load} aria-label="refresh"><FiRefreshCw /></Button>
          <Button onClick={runProbes} disabled={probing}><FiPlay className="mr-1 inline" />{probing ? L("চলছে…", "Running…") : L("এখনই প্রোব", "Run probes")}</Button>
        </div>
      </div>

      {openInc.length > 0 && (
        <div className="rounded-xl border-2 border-red-500 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert">
          <FiAlertTriangle className="mr-1 inline" />{L(`${openInc.length}টি খোলা সমস্যা`, `${openInc.length} open incident(s)`)}: {openInc.slice(0, 3).map((i) => i.title).join(" · ")}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {scores.map((r) => {
          const [bn, en, tone] = GRADE[r.grade];
          return (
            <div key={r.key} className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
              <p className="text-xs text-gray-500">{L(...SERVICE[r.key])}</p>
              <p className="text-2xl font-bold tabular-nums">{r.score == null ? <span className="text-xs text-gray-400">{NA}</span> : r.score}</p>
              <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] text-white ${tone}`}>{L(bn, en)}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-gray-500">{L("স্কোর = সফলতার হার (৭০) + গতি (২০) + খোলা সমস্যা নেই (১০)। যথেষ্ট নমুনা না থাকলে স্কোর দেখানো হয় না।", "Score = success rate (70) + speed (20) + no open incident (10). No score without enough samples.")}</p>

      <Section title={L("সিস্টেম ও প্রোব", "System & probes")}>
        <Metric label={L("API সাড়া (এই ব্রাউজার)", "API round-trip (this browser)")} value={client.api == null ? NA : msText(client.api)} />
        <Metric label={L("রিয়েলটাইম ইকো", "Realtime echo")} value={client.realtime == null ? NA : msText(client.realtime)} sub={client.realtimeState} warn={client.realtimeState !== "ok"} />
        <Metric label={L("ডাটাবেস স্ন্যাপশট", "DB snapshot query")} value={msText(snap.db_snapshot_ms) || NA} />
        {["website", "auth", "database", "storage", "functions"].map((k) => {
          const p = probes[`probe:${k}`];
          return <Metric key={k} label={`Probe: ${k}`} value={p ? (p.details?.latency_ms != null ? msText(p.details.latency_ms) : p.status) : NA} sub={p ? `${p.status} · ${ago(p.at)}` : L("প্রোব এখনো চলেনি", "probe has not run")} warn={p && p.status !== "ok"} />;
        })}
        <Metric label={L("প্রোভাইডার", "Providers")} value={probes["probe:providers"]?.status || NA} sub={probes["probe:providers"]?.message} warn={probes["probe:providers"] && probes["probe:providers"].status !== "ok"} />
      </Section>

      <Section title={L("নোটিফিকেশন", "Notifications")}>
        <Metric label={L("তৈরি", "Generated")} value={show(n.generated)} />
        <Metric label={L("পাঠানো", "Sent")} value={show(n.sent)} sub={attempted ? `${pct(n.sent, attempted)}%` : null} />
        <Metric label={L("ব্যর্থ", "Failed")} value={show(n.failed)} warn={n.failed > 0} />
        <Metric label={L("আবার চেষ্টার কিউ", "Retry queue")} value={show(n.retry_queue)} />
        <Metric label={L("এখন বাকি / দেরি", "Pending / overdue now")} value={`${show(n.pending_now)} / ${show(n.overdue_now)}`} sub={n.oldest_overdue_s != null ? `${L("সবচেয়ে পুরনো", "oldest")} ${n.oldest_overdue_s}s` : null} warn={n.overdue_now > 0} />
        <Metric label={L("পাঠাতে গড় / p95 সময়", "Dispatch avg / p95")} value={n.avg_dispatch_ms == null ? NA : `${msText(n.avg_dispatch_ms)} / ${msText(n.p95_dispatch_ms)}`} />
        <Metric label={L("ফোনে পৌঁছানোর রসিদ", "Device receipts")} value={`${show(n.push_receipts)} / ${show(n.push_sent)}`} sub={n.push_sent ? `${pct(n.push_receipts, n.push_sent)}%` : null} />
        <Metric label={L("ফোনে পৌঁছাতে গড় সময়", "Avg time to device")} value={msText(n.avg_device_ms) || NA} />
        <Metric label={L("সক্রিয় ব্রাউজার সাবস্ক্রিপশন", "Active web push subs")} value={show(n.web_push_active)} sub={`${L("নিষ্ক্রিয়", "inactive")} ${show(n.web_push_inactive)}`} />
        <Metric label={L("লিংক করা ফোন / FCM টোকেন", "Linked phones / FCM tokens")} value={`${show(d.linked_phones)} / ${show(d.with_fcm)}`} warn={d.linked_phones > 0 && !d.with_fcm} sub={`HW ${show(d.hafizul_waqt)} · MSG ${show(d.al_ahsan_message)}`} />
        <Metric label={L("চ্যানেল", "By channel")} value={Object.entries(n.by_channel || {}).map(([k, v]) => `${k} ${v}`).join(" · ") || NA} />
      </Section>
      {(n.provider_errors || []).length > 0 && (
        <Card className="!p-4">
          <h3 className="mb-2 font-semibold">{L("প্রোভাইডারের ত্রুটি", "Provider errors")}</h3>
          <ul className="space-y-1 text-xs">{n.provider_errors.map((e, i) => <li key={i} className="flex gap-2"><b className="w-16 shrink-0">{e.provider}</b><span className="flex-1 break-all">{e.error || "—"}</span><span>×{e.count}</span><span className="text-gray-500">{ago(e.last)}</span></li>)}</ul>
        </Card>
      )}

      <Section title={L("মেসেজিং", "Messaging")}>
        <Metric label={L("নিবন্ধিত ব্যবহারকারী", "Registered users")} value={show(m.registered_users)} />
        <Metric label={L("সক্রিয় (এই সময়ে)", "Active in window")} value={show(m.active_users)} />
        <Metric label={L("এখন অনলাইন", "Online now")} value={show(m.online_users)} />
        <Metric label={L("মেসেজ", "Messages")} value={show(m.messages)} sub={`${show(m.messages_per_min)}/min`} />
        <Metric label={L("সক্রিয় কথোপকথন", "Active conversations")} value={show(m.active_conversations)} />
        <Metric label={L("পৌঁছেছে / পড়া হয়েছে", "Delivered / read")} value={`${show(m.delivered)} / ${show(m.read)}`} />
        <Metric label={L("অফিসিয়াল বার্তা বাকি", "Official outbox pending")} value={show(m.system_outbox_pending)} warn={m.system_outbox_pending > 10} />
        <Metric label={L("চ্যাট পুশ ব্যর্থ", "Chat push failed")} value={show(m.chat_push_failed)} warn={m.chat_push_failed > 0} />
      </Section>

      <Section title={L("কল", "Calls")}>
        <Metric label={L("শুরু", "Started")} value={show(c.started)} />
        <Metric label={L("এখন চলছে", "Active now")} value={show(c.active_now)} />
        <Metric label={L("সম্পন্ন", "Completed")} value={show(c.completed)} />
        <Metric label={L("মিসড / প্রত্যাখ্যাত", "Missed / declined")} value={`${show(c.missed)} / ${show(c.declined)}`} />
        <Metric label={L("ব্যর্থ", "Failed")} value={show(c.failed)} warn={c.failed > 0} />
        <Metric label={L("সংযোগে গড় সময়", "Avg time to answer")} value={msText(c.avg_connect_ms) || NA} />
        <Metric label={L("গড় দৈর্ঘ্য", "Avg duration")} value={c.avg_duration_s == null ? NA : `${c.avg_duration_s}s`} />
        <Metric label={L("TURN সার্ভার", "TURN relay")} value={probes["probe:providers"]?.details ? (probes["probe:providers"].details.turn ? L("কনফিগার করা", "configured") : L("নেই", "missing")) : NA} warn={probes["probe:providers"]?.details && !probes["probe:providers"].details.turn} />
        <Metric label={L("মিডিয়া মান (জিটার/লস)", "Media quality (jitter/loss)")} value={NA} sub={L("ফোন থেকে WebRTC পরিসংখ্যান এখনো সংগ্রহ হয় না", "WebRTC stats are not collected from devices yet")} />
      </Section>

      <Section title={L("শিডিউলার ও রুটিন", "Scheduler & routines")}>
        {["scheduler", "dispatcher", "hw-planner", "messenger"].map((k) => (
          <Metric key={k} label={`${L("হার্টবিট", "Heartbeat")}: ${k}`} value={ago(s.heartbeat?.[k]?.at)} sub={s.heartbeat?.[k]?.status} warn={s.heartbeat?.[k]?.status === "error"} />
        ))}
        <Metric label={L("সক্রিয় রুটিন", "Active routines")} value={show(s.active_routines)} sub={`${L("কলসহ", "with calls")} ${show(s.voice_tasks)}`} />
        <Metric label={L("নির্ধারিত রিমাইন্ডার", "Scheduled reminders")} value={show(s.scheduled_reminders)} />
        <Metric label={L("নির্ধারিত AI কল", "Scheduled AI calls")} value={show(s.scheduled_ai_calls)} />
        <Metric label={L("সম্পন্ন / ব্যর্থ কাজ", "Completed / failed jobs")} value={`${show(s.completed_jobs)} / ${show(s.failed_jobs)}`} />
        <Metric label={L("শেষ পাঠানো", "Last dispatch")} value={ago(s.last_dispatch)} />
        <Metric label={L("পরের কাজ", "Next job")} value={s.next_job_at ? when(s.next_job_at) : NA} />
        <Metric label={L("থ্রুপুট", "Throughput")} value={show(s.throughput_per_min, "/min")} />
      </Section>
      <Card className="!p-4">
        <h3 className="mb-2 font-semibold">{L("ক্রন জব", "Cron jobs")}</h3>
        {Array.isArray(s.cron) ? (
          <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-gray-500"><th>Job</th><th>Schedule</th><th>{L("শেষ রান", "Last run")}</th><th>Status</th><th>ms</th><th>{L("২৪ঘ ব্যর্থ/মোট", "24h failed/runs")}</th></tr></thead>
            <tbody>{s.cron.map((j) => <tr key={j.job} className="border-t border-gray-100 dark:border-slate-700"><td>{j.job}</td><td className="font-mono">{j.schedule}</td><td>{ago(j.last_start)}</td><td className={j.last_status === "failed" ? "text-red-600" : ""}>{j.last_status || (j.active ? "—" : "paused")}</td><td>{j.last_ms ?? "—"}</td><td>{j.failed_24h ?? "—"}/{j.runs_24h ?? "—"}</td></tr>)}</tbody></table></div>
        ) : <p className="text-xs text-gray-400">{NA}</p>}
      </Card>

      <Card className="!p-4">
        <h3 className="mb-2 font-semibold">{L("সমস্যা ও ঘটনা", "Incidents")}</h3>
        {(snap.incidents || []).length === 0 ? <p className="text-sm text-emerald-700"><FiCheckCircle className="mr-1 inline" />{L("এই সময়ে কোনো সমস্যা নেই", "No incidents in this window")}</p> : (
          <ul className="space-y-2">{snap.incidents.map((i) => (
            <li key={i.id} className={`rounded-lg border-l-4 p-3 text-sm ${SEV[i.severity] || ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b>{i.title}</b>
                <span className="text-xs">{i.service} · {i.severity} · {i.status} · ×{i.occurrences}</span>
              </div>
              <p className="text-xs text-gray-600 dark:text-slate-300">{L("শুরু", "Opened")} {when(i.opened_at)} · {L("শেষ দেখা", "last seen")} {ago(i.last_seen_at)}{i.resolved_at ? ` · ${L("সমাধান", "resolved")} ${when(i.resolved_at)}${i.auto_resolved ? " (auto)" : ""}` : ""}</p>
              {i.resolution_note && <p className="mt-1 text-xs italic">{i.resolution_note}</p>}
              {i.status !== "resolved" && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input className="min-w-0 flex-1 rounded border px-2 py-1 text-xs dark:bg-slate-800" placeholder={L("সমাধানের নোট", "Resolution note")} value={notes[i.id] || ""} onChange={(e) => setNotes((x) => ({ ...x, [i.id]: e.target.value }))} />
                  {i.status === "open" && <Button variant="ghost" onClick={() => act(i.id, "acknowledge")}>{L("দেখেছি", "Acknowledge")}</Button>}
                  <Button onClick={() => act(i.id, "resolve")}>{L("সমাধান হয়েছে", "Resolve")}</Button>
                </div>
              )}
            </li>
          ))}</ul>
        )}
      </Card>

      <Card className="!p-4">
        <h3 className="mb-2 font-semibold">{L("সাম্প্রতিক ইভেন্ট", "Recent events")}</h3>
        <ul className="max-h-72 space-y-1 overflow-y-auto text-xs">
          {(snap.recent_events || []).map((e, i) => <li key={i} className="flex gap-2"><span className="w-12 shrink-0 text-gray-500">{ago(e.at)}</span><b className="w-20 shrink-0">{e.component}</b><span className={e.status === "error" ? "text-red-600" : e.status === "warning" ? "text-amber-600" : ""}>{e.message}</span></li>)}
          {(snap.recent_events || []).length === 0 && <li className="text-gray-400">{NA}</li>}
        </ul>
      </Card>
    </div>
  );
}
