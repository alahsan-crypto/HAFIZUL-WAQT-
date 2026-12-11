/* eslint-disable react/prop-types */
// Super admin → "ইন্টেলিজেন্স সেন্টার": the Central Intelligence Engine, the Gemini Live agent and the
// bridge between them, the live network, the delivery policy, recovery and approvals.
// Every figure comes from the database (ce_* tables and RPCs) or a real measurement; anything that
// is not measured shows "NOT AVAILABLE". No button here pretends: each one calls a real server action.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { FiAlertTriangle, FiCheckCircle, FiCpu, FiMic, FiRefreshCw, FiSend, FiX } from "react-icons/fi";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, Spinner, Toggle, inputCls } from "../components/ui";
import { EXPECTED, LAYOUT, edgeState } from "./intelligenceMap";

const NA = "NOT AVAILABLE";
const show = (v, suffix = "") => (v === null || v === undefined || v === "" || Number.isNaN(v) ? NA : `${typeof v === "number" ? v.toLocaleString() : v}${suffix}`);
const when = (d) => (d ? new Date(d).toLocaleString() : NA);
const ago = (d) => {
  if (!d) return NA;
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : s < 172800 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
};

const COLOR = { ok: "#16a34a", slow: "#d97706", failed: "#dc2626", none: "#94a3b8" };
const ST_BN = { ok: ["সচল", "Online"], slow: ["ধীর", "Slow"], failed: ["ব্যর্থ", "Failed"], none: ["তথ্য নেই", NA] };

function nodeState(id, snap) {
  const n = snap?.nodes?.[id] || {};
  if (n.status === "online") return "ok";
  if (n.status === "offline" || n.status === "down") return "failed";
  if (n.status === "slow" || n.status === "degraded") return "slow";
  const edges = Object.values(snap?.edges || {}).filter((e) => e.source === id || e.target === id).map(edgeState).filter((s) => s !== "none");
  if (!edges.length) return "none";
  if (edges.includes("failed")) return "failed";
  if (edges.includes("slow")) return "slow";
  return "ok";
}

function useRpc(supabase) {
  return useCallback(async (fn, args) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }, [supabase]);
}

const Section = ({ title, right, children }) => (
  <Card className="!p-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{title}</h3>{right}</div>
    {children}
  </Card>
);
const Pill = ({ s, L }) => (
  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: COLOR[s] || COLOR.none }}>
    {L(...(ST_BN[s] || ST_BN.none))}
  </span>
);

// ---------------------------------------------------------------- overview + self test
function Overview({ L, rpc }) {
  const [agents, setAgents] = useState(null);
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const { supabase } = useNamaz();
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [{ data: a }, t] = await Promise.all([supabase.from("ce_agents").select("*").order("id"), rpc("ce_self_test")]);
      setAgents(a || []); setTest(t);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }, [supabase, rpc]);
  useEffect(() => { load(); }, [load]);
  const runTick = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("central-engine", { body: { action: "tick" } });
    setBusy(false);
    if (error || !data?.ok) toast.error(error?.message || data?.error || L("চালানো যায়নি", "Could not run"));
    else { toast.success(L("কেন্দ্রীয় ইঞ্জিন এখন চলেছে", "Central engine ran")); load(); }
  };
  const ST = { success: ["সফল", "Success", "text-emerald-600"], failed: ["ব্যর্থ", "Failed", "text-red-600"], not_tested: ["পরীক্ষা হয়নি", "Not tested", "text-gray-500"] };
  return (
    <div className="space-y-4">
      <Section title={L("দুটি AI ও ব্রিজ", "The two AIs and the bridge")}
        right={<div className="flex gap-2"><Button variant="ghost" onClick={load} disabled={busy}><FiRefreshCw className="mr-1 inline" />{L("হালনাগাদ", "Refresh")}</Button><Button onClick={runTick} disabled={busy}><FiCpu className="mr-1 inline" />{L("ইঞ্জিন এখনই চালান", "Run engine now")}</Button></div>}>
        {!agents ? <Spinner /> : (
          <div className="grid gap-3 md:grid-cols-3">
            {agents.map((a) => {
              const fresh = a.last_heartbeat_at && Date.now() - new Date(a.last_heartbeat_at).getTime() < 5 * 60000;
              const s = !a.last_heartbeat_at ? "none" : a.last_error_at && (!a.last_ok_at || a.last_error_at > a.last_ok_at) ? "failed" : fresh ? "ok" : "slow";
              return (
                <div key={a.id} className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
                  <div className="flex items-center justify-between gap-2"><p className="font-semibold">{a.name}</p><Pill s={s} L={L} /></div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">{a.description}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-2 text-xs">
                    <dt className="text-gray-500">{L("সর্বশেষ সাড়া", "Last heartbeat")}</dt><dd>{ago(a.last_heartbeat_at)}</dd>
                    <dt className="text-gray-500">{L("সর্বশেষ সফল", "Last success")}</dt><dd>{ago(a.last_ok_at)}</dd>
                    <dt className="text-gray-500">{L("মডেল", "Model")}</dt><dd className="truncate">{show(a.model)}</dd>
                  </dl>
                  {a.last_error && <p className="mt-2 rounded bg-red-50 p-2 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300">{a.last_error} · {ago(a.last_error_at)}</p>}
                </div>
              );
            })}
          </div>
        )}
      </Section>
      <Section title={L("প্রোডাকশন যাচাই (বাস্তব ডেটা থেকে)", "Production verification (from real data)")}>
        {!test ? <Spinner /> : (
          <ul className="divide-y divide-gray-100 text-sm dark:divide-slate-800">
            {(test.checks || []).map((c) => (
              <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{c.label}</span>
                <span className="flex items-center gap-2"><code className="text-[11px] text-gray-500">{JSON.stringify(c.evidence)}</code>
                  <b className={(ST[c.status] || ST.not_tested)[2]}>{L((ST[c.status] || ST.not_tested)[0], (ST[c.status] || ST.not_tested)[1])}</b></span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- ask the engine / talk to Gemini
function Ask({ L, lang }) {
  const { supabase } = useNamaz();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([]);
  const ask = async (text) => {
    const question = (text ?? q).trim();
    if (!question) return;
    setBusy(true); setQ("");
    const { data, error } = await supabase.functions.invoke("central-engine", { body: { action: "ask", question, lang: lang === "en" ? "en" : "bn" } });
    setBusy(false);
    setLog((l) => [{ question, at: new Date(), ...(error ? { ok: false, error: error.message } : data) }, ...l]);
  };
  const SAMPLES = [
    L("এখন কোন ইঞ্জিন চালু আছে?", "Which engines are running now?"),
    L("আজ কতগুলো নোটিফিকেশন ব্যর্থ হয়েছে?", "How many notifications failed today?"),
    L("Gmail কেন পাঠানো যাচ্ছে না?", "Why is Gmail not sending?"),
    L("কোন সংযোগটি ধীর?", "Which link is slow?"),
    L("কোন সমস্যা এখনো সমাধান হয়নি?", "Which problems are still open?"),
  ];
  return (
    <div className="space-y-4">
      <Section title={L("কেন্দ্রীয় ইঞ্জিনকে প্রশ্ন করুন", "Ask the central engine")}
        right={<Link to="/call/ai/new?admin=1" className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white"><FiMic />{L("Gemini-এর সঙ্গে কথা বলুন (অ্যাডমিন)", "Talk to Gemini (admin)")}</Link>}>
        <p className="mb-2 text-xs text-gray-500 dark:text-slate-400">{L("উত্তর আসে ডাটাবেসের বাস্তব তথ্য থেকে। ভয়েস কলে সার্ভার প্রতিবার আপনার অ্যাডমিন ভূমিকা যাচাই করে; শুধু কণ্ঠ শুনে কাউকে অ্যাডমিন ধরা হয় না।", "Answers come from live database facts. On a voice call the server checks your admin role on every request; nobody is treated as an admin by voice alone.")}</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} maxLength={1000} placeholder={L("যেমন: আজ কতজনের রিমাইন্ডার pending?", "e.g. how many reminders are pending?")} />
          <Button type="submit" disabled={busy || !q.trim()}><FiSend className="inline" /></Button>
        </form>
        <div className="mt-2 flex flex-wrap gap-2">{SAMPLES.map((s) => <button key={s} type="button" className="rounded-full border px-3 py-1 text-xs hover:bg-gray-50 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
        {busy && <div className="mt-3"><Spinner /></div>}
      </Section>
      {log.map((m, i) => (
        <Card key={i} className="!p-4">
          <p className="text-sm font-semibold">{m.question}</p>
          {m.ok === false ? <p className="mt-2 text-sm text-red-600">{m.error}</p> : <p className="mt-2 whitespace-pre-wrap text-sm">{m.answer}</p>}
          <p className="mt-2 text-[11px] text-gray-500">{m.via === "gemini" ? "Gemini" : L("নিয়মভিত্তিক উত্তর (মডেল পাওয়া যায়নি)", "Rule-based answer (model unavailable)")} · {show(m.latency_ms, " ms")} · {m.at.toLocaleTimeString()}{m.fallback_reason ? ` · ${m.fallback_reason}` : ""}</p>
        </Card>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- live neural network
function EdgeDetail({ L, rpc, edge, minutes, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => { rpc("ce_edge_detail", { _source: edge.source, _target: edge.target, _minutes: Math.max(minutes, 60) }).then(setD).catch((e) => toast.error(e.message)); }, [rpc, edge, minutes]);
  return (
    <Section title={`${edge.source} → ${edge.target}`} right={<button type="button" onClick={onClose} aria-label="close"><FiX /></button>}>
      <div className="grid gap-2 text-xs sm:grid-cols-4">
        {[["Requests", edge.calls], ["OK", edge.ok], ["Slow", edge.slow], ["Failed", edge.failed], ["Avg", show(edge.avg_ms, " ms")], ["p95", show(edge.p95_ms, " ms")],
          ["Min / max", edge.calls ? `${edge.min_ms} / ${edge.max_ms} ms` : NA], ["Per minute", show(edge.per_min)],
          [L("নেটওয়ার্ক", "Network"), show(edge.avg_network_ms, " ms")], [L("প্রসেসিং", "Processing"), show(edge.avg_processing_ms, " ms")],
          [L("কিউতে অপেক্ষা", "Queue wait"), show(edge.avg_queue_ms, " ms")], [L("সর্বশেষ ব্যর্থতা", "Last failure"), when(edge.last_fail_at)]].map(([k, v]) => (
          <div key={k} className="rounded-lg border p-2 dark:border-slate-700"><p className="text-gray-500">{k}</p><p className="font-semibold">{v ?? NA}</p></div>
        ))}
      </div>
      {edge.operations?.length > 0 && <p className="mt-2 text-xs text-gray-500">{L("অপারেশন", "Operations")}: {edge.operations.join(", ")}</p>}
      {!d ? <Spinner /> : (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold">{L("ত্রুটি", "Errors")}</p>
            {d.errors.length ? d.errors.map((e, i) => <p key={i} className="text-xs text-red-600">{e.count}× {e.error} · {ago(e.last)}</p>) : <p className="text-xs text-gray-500">{L("কোনো ত্রুটি নেই", "No errors")}</p>}
            <p className="mb-1 mt-3 text-xs font-semibold">{L("সংশ্লিষ্ট সমস্যা", "Related incidents")}</p>
            {d.incidents.length ? d.incidents.map((x, i) => <p key={i} className="text-xs">{x.severity} · {x.title} · {x.status}</p>) : <p className="text-xs text-gray-500">—</p>}
            {d.retries && <p className="mt-3 text-xs">{L("রিট্রাইতে", "Retrying")}: {d.retries.retrying} · {L("ব্যর্থ", "Failed")}: {d.retries.failed}</p>}
          </div>
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-[11px]"><thead><tr className="text-left text-gray-500"><th>{L("সময়", "Time")}</th><th>op</th><th>ms</th><th>{L("অবস্থা", "Status")}</th></tr></thead>
              <tbody>{d.traces.map((t, i) => <tr key={i} className="border-t dark:border-slate-800"><td>{new Date(t.created_at).toLocaleTimeString()}</td><td>{t.operation}</td><td>{show(t.duration_ms)}</td><td style={{ color: COLOR[t.status] }}>{t.status}{t.error ? ` · ${t.error}` : ""}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}
    </Section>
  );
}

function LiveNetwork({ L, rpc }) {
  const [minutes, setMinutes] = useState(15);
  const [snap, setSnap] = useState(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState(null);
  const [filter, setFilter] = useState("all");
  const timer = useRef(null);
  const load = useCallback(async () => {
    const t0 = performance.now();
    try {
      const s = await rpc("ce_network_snapshot", { _minutes: minutes });
      setSnap(s); setErr("");
      rpc("ce_client_trace", { _operation: "snapshot", _ms: Math.round(performance.now() - t0), _ok: true }).catch(() => {});
    } catch (e) {
      setErr(e.message);
      rpc("ce_client_trace", { _operation: "snapshot", _ms: Math.round(performance.now() - t0), _ok: false, _error: e.message }).catch(() => {});
    }
  }, [rpc, minutes]);
  useEffect(() => { load(); timer.current = setInterval(load, 10000); return () => clearInterval(timer.current); }, [load]);

  const edges = useMemo(() => {
    const m = { ...(snap?.edges || {}) };
    for (const k of EXPECTED) if (!m[k]) { const [source, target] = k.split(">"); m[k] = { source, target, calls: 0 }; }
    return Object.entries(m).filter(([, e]) => LAYOUT[e.source] && LAYOUT[e.target]).map(([k, e]) => ({ key: k, ...e, state: edgeState(e) }));
  }, [snap]);
  const events = (snap?.events || []).filter((e) => filter === "all" || (filter === "errors" ? ["failed", "critical", "warning"].includes(e.status) : e.type === filter));
  const infra = snap?.infra || {};
  const host = infra.host || {};
  const Metric = ({ k, v }) => <div className="rounded-lg border p-2 text-xs dark:border-slate-700"><p className="text-gray-500">{k}</p><p className={`font-bold ${v === NA ? "text-[10px] text-gray-400" : ""}`}>{v}</p></div>;
  return (
    <div className="space-y-4">
      <Section title={L("লাইভ নিউরাল নেটওয়ার্ক", "Live neural network")}
        right={<div className="flex items-center gap-2 text-xs">
          {[5, 15, 60, 360, 1440].map((m) => <button key={m} type="button" onClick={() => setMinutes(m)} className={`rounded px-2 py-1 ${m === minutes ? "bg-primary text-white" : "border dark:border-slate-700"}`}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>)}
          <span className="text-gray-500">{snap ? `${L("হালনাগাদ", "Updated")} ${ago(snap.generated_at)} · DB ${snap.db_ms} ms` : ""}</span></div>}>
        {err && <Notice tone="red">{err}</Notice>}
        {!snap ? <Spinner /> : (
          <div className="overflow-x-auto">
            <svg viewBox="0 0 1000 560" className="min-w-[760px] w-full" role="img" aria-label={L("সিস্টেম সংযোগের মানচিত্র", "System connection map")}>
              <style>{`.ce-flow{stroke-dasharray:6 8;animation:ceflow var(--spd,2s) linear infinite}@keyframes ceflow{to{stroke-dashoffset:-28}}@media (prefers-reduced-motion:reduce){.ce-flow{animation:none}}`}</style>
              {edges.map((e) => {
                const [x1, y1] = LAYOUT[e.source]; const [x2, y2] = LAYOUT[e.target];
                const spd = e.per_min > 0 ? `${Math.max(0.5, 3 - Math.log10(1 + e.per_min) * 1.5)}s` : "3s";
                return (
                  <g key={e.key} onClick={() => setPick(e)} className="cursor-pointer">
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="14" />
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={COLOR[e.state]} strokeWidth={e.state === "none" ? 1.5 : 3}
                      strokeDasharray={e.state === "none" ? "4 6" : undefined} className={e.state !== "none" ? "ce-flow" : ""} style={{ "--spd": spd }}>
                      <title>{`${e.source} → ${e.target}: ${e.calls ? `${e.calls} req, avg ${e.avg_ms} ms, p95 ${e.p95_ms} ms, ${e.failed} failed` : NA}`}</title>
                    </line>
                    {e.calls > 0 && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 4} fontSize="10" textAnchor="middle" className="fill-gray-600 dark:fill-slate-300">{e.avg_ms} ms</text>}
                  </g>
                );
              })}
              {Object.entries(LAYOUT).map(([id, [x, y, bn, en]]) => {
                const s = nodeState(id, snap);
                return (
                  <g key={id}>
                    <circle cx={x} cy={y} r="22" fill="white" stroke={COLOR[s]} strokeWidth="4" className="dark:fill-slate-900" />
                    <circle cx={x} cy={y} r="7" fill={COLOR[s]} />
                    <text x={x} y={y + 38} fontSize="12" textAnchor="middle" className="fill-gray-800 font-semibold dark:fill-slate-100">{L(bn, en)}</text>
                  </g>
                );
              })}
            </svg>
            <p className="mt-1 text-[11px] text-gray-500">{L("সবুজ = সচল, হলুদ = ধীর, লাল = ব্যর্থ, ধূসর ড্যাশ = এই সময়ে কোনো পরিমাপ নেই (NOT AVAILABLE)। লাইনে ক্লিক করে বিস্তারিত দেখুন।", "Green = online, amber = slow, red = failed, grey dashed = no measurement in this window (NOT AVAILABLE). Click a line for details.")}</p>
          </div>
        )}
      </Section>
      {pick && <EdgeDetail L={L} rpc={rpc} edge={pick} minutes={minutes} onClose={() => setPick(null)} />}
      {snap && (
        <Section title={L("অবকাঠামো", "Infrastructure")}>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Metric k="CPU" v={show(host.cpu_pct, "%")} />
            <Metric k={L("মেমরি", "Memory")} v={show(host.memory_pct, "%")} />
            <Metric k={L("ডিস্ক", "Disk")} v={show(host.disk_pct, "%")} />
            <Metric k={L("DB সংযোগ", "DB connections")} v={`${show(infra.db_connections)} / ${show(infra.db_max_connections)}`} />
            <Metric k={L("সক্রিয় কোয়েরি", "Active queries")} v={show(infra.db_active_queries)} />
            <Metric k="Cache hit" v={show(infra.db_cache_hit_pct, "%")} />
            <Metric k={L("কিউ ব্যাকলগ", "Queue backlog")} v={show(infra.queue_backlog)} />
            <Metric k={L("থ্রুপুট/মিনিট", "Throughput/min")} v={show(infra.throughput_per_min)} />
            <Metric k={L("ত্রুটির হার", "Error rate")} v={show(infra.error_rate_pct, "%")} />
            <Metric k={L("API গড় সময়", "API avg")} v={show(infra.api_avg_ms, " ms")} />
            <Metric k={L("Edge গড় সময়", "Edge avg")} v={show(infra.edge_avg_ms, " ms")} />
            <Metric k={L("প্রাপ্যতা", "Availability")} v={show(infra.availability_pct, "%")} />
          </div>
        </Section>
      )}
      {snap && (
        <Section title={L("ইভেন্ট টাইমলাইন", "Event timeline")}
          right={<select className={`${inputCls} !w-auto text-xs`} value={filter} onChange={(e) => setFilter(e.target.value)}>
            {[["all", "সব", "All"], ["errors", "শুধু সমস্যা", "Problems only"], ["trace", "অনুরোধ", "Requests"], ["bridge", "AI ব্রিজ", "AI bridge"], ["incident", "ইনসিডেন্ট", "Incidents"], ["decision", "সিদ্ধান্ত", "Decisions"]].map(([v, b, e]) => <option key={v} value={v}>{L(b, e)}</option>)}
          </select>}>
          <ul className="max-h-96 divide-y divide-gray-100 overflow-auto text-xs dark:divide-slate-800">
            {events.length === 0 && <li className="py-2 text-gray-500">{L("এই সময়ে কোনো ইভেন্ট নেই", "No events in this window")}</li>}
            {events.map((e, i) => (
              <li key={i} className="flex flex-wrap gap-2 py-1.5">
                <span className="w-20 shrink-0 text-gray-500">{new Date(e.at).toLocaleTimeString()}</span>
                <span className="w-16 shrink-0 font-semibold">{e.type}</span>
                <span className="flex-1">{e.source}{e.target ? ` → ${e.target}` : ""} · {e.title}{e.error ? <span className="text-red-600"> · {e.error}</span> : null}</span>
                <span style={{ color: COLOR[e.status] || undefined }}>{e.status}{e.ms != null ? ` · ${e.ms} ms` : ""}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- bridge log (realtime)
function Bridge({ L }) {
  const { supabase } = useNamaz();
  const [rows, setRows] = useState(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from("ce_bridge_messages").select("*").order("created_at", { ascending: false }).limit(100);
    setRows(data || []);
  }, [supabase]);
  useEffect(() => {
    load();
    const ch = supabase.channel("ce-bridge").on("postgres_changes", { event: "INSERT", schema: "public", table: "ce_bridge_messages" }, (p) => setRows((r) => [p.new, ...(r || [])].slice(0, 100))).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, load]);
  return (
    <Section title={L("Dual AI ব্রিজ — প্রতিটি বার্তা", "Dual AI bridge — every message")} right={<Button variant="ghost" onClick={load}><FiRefreshCw className="inline" /></Button>}>
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-gray-500">{L("এখনো কোনো বার্তা নেই। প্রশ্ন করুন বা অ্যাডমিন ভয়েস কল দিন।", "No messages yet. Ask a question or start an admin voice call.")}</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-xs">
          <thead><tr className="text-left text-gray-500"><th className="p-1">{L("সময়", "Time")}</th><th>{L("উৎস → গন্তব্য", "Source → destination")}</th><th>{L("ধরন", "Kind")}</th><th>{L("বিষয়", "Topic")}</th><th>{L("অবস্থা", "Status")}</th><th>{L("সময় লেগেছে", "Latency")}</th><th>{L("ত্রুটি", "Error")}</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-t dark:border-slate-800">
              <td className="p-1">{new Date(r.created_at).toLocaleTimeString()}</td><td>{r.source} → {r.destination}</td><td>{r.kind}</td><td>{r.topic || "—"}</td>
              <td style={{ color: r.status === "failed" ? COLOR.failed : undefined }}>{r.status}</td><td>{show(r.latency_ms, " ms")}</td><td className="text-red-600">{r.error || ""}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- delivery & scheduling policy
const CH = [["push", "পুশ", "Push"], ["in_app", "ইনবক্স", "In-app"], ["email", "Gmail", "Gmail"], ["voice", "ভয়েস কল", "Voice calls"]];
function Policy({ L, rpc }) {
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { rpc("ce_policy").then(setP).catch((e) => toast.error(e.message)); }, [rpc]);
  if (!p) return <Spinner />;
  const set = (path, v) => setP((old) => {
    const n = structuredClone(old); let o = n;
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]] ??= {};
    o[path[path.length - 1]] = v; return n;
  });
  const num = (path, label, min = 0) => (
    <Field label={label}><input type="number" min={min} className={inputCls} value={path.reduce((o, k) => o?.[k], p) ?? ""} onChange={(e) => set(path, e.target.value === "" ? "" : Number(e.target.value))} /></Field>
  );
  const save = async () => {
    setBusy(true);
    try { setP(await rpc("ce_policy_save", { _p: p })); toast.success(L("নীতি সংরক্ষিত ও অডিট লগে রাখা হয়েছে", "Policy saved and audited")); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Notice tone="gold">{L("এই নীতি নামাজ ও ২৪ ঘণ্টার রুটিন — দুই ইঞ্জিনের একই ডেলিভারি কিউতে প্রয়োগ হয় (আলাদা শিডিউলার নয়)। সময় Asia/Dhaka, সংরক্ষণ UTC-তে।", "This policy applies to the one delivery queue shared by the prayer and 24-hour routine engines (no second scheduler). Times are Asia/Dhaka, stored in UTC.")}</Notice>
      <Section title={L("প্রতি ব্যবহারকারীর সীমা", "Per-user limits")}>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
          <thead><tr className="text-left text-xs text-gray-500"><th /><th>{L("দিনে", "Day")}</th><th>{L("সপ্তাহে", "Week")}</th><th>{L("মাসে", "Month")}</th></tr></thead>
          <tbody>{CH.map(([c, bn, en]) => (
            <tr key={c}><td className="pr-2 font-medium">{L(bn, en)}</td>{["day", "week", "month"].map((per) => (
              <td key={per} className="p-1"><input type="number" min={0} className={inputCls} value={p.limits?.[c]?.[per] ?? ""} onChange={(e) => set(["limits", c, per], Number(e.target.value))} /></td>
            ))}</tr>
          ))}</tbody>
        </table></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{num(["gmail", "global_daily"], L("Gmail — সারা প্ল্যাটফর্মে দৈনিক সীমা", "Gmail — platform daily limit"))}</div>
      </Section>
      <Section title={L("রিট্রাই", "Retries")}>
        <div className="grid gap-3 sm:grid-cols-4">
          {num(["retry", "interval_seconds"], L("প্রথম অপেক্ষা (সেকেন্ড)", "First wait (s)"), 10)}
          {num(["retry", "backoff"], L("প্রতিবার গুণ", "Backoff ×"), 1)}
          {num(["retry", "max_interval_seconds"], L("সর্বোচ্চ অপেক্ষা (সেকেন্ড)", "Max wait (s)"), 10)}
          {num(["retry", "max_attempts"], L("সর্বোচ্চ চেষ্টা", "Max attempts"), 1)}
        </div>
      </Section>
      <Section title={L("নীরব সময় (Quiet hours)", "Quiet hours")}>
        <Toggle checked={!!p.quiet_hours?.enabled} onChange={(v) => set(["quiet_hours", "enabled"], v)} label={L("চালু", "On")} description={L("জরুরি ধরন (নিচে) ছাড়া অন্য বার্তা এই সময়ে যাবে না।", "Except urgent kinds (below), nothing is sent in this window.")} />
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label={L("শুরু", "Start")}><input type="time" className={inputCls} value={p.quiet_hours?.start || "23:00"} onChange={(e) => set(["quiet_hours", "start"], e.target.value)} /></Field>
          <Field label={L("শেষ", "End")}><input type="time" className={inputCls} value={p.quiet_hours?.end || "04:00"} onChange={(e) => set(["quiet_hours", "end"], e.target.value)} /></Field>
          <Field label={L("এ সময়ের বার্তা", "Messages in this window")}><select className={inputCls} value={p.quiet_hours?.mode || "skip"} onChange={(e) => set(["quiet_hours", "mode"], e.target.value)}>
            <option value="skip">{L("বাদ দিন", "Skip")}</option><option value="defer">{L("শেষে পাঠান", "Send after")}</option></select></Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={L("জরুরি ধরন (কমা দিয়ে)", "Urgent kinds (comma separated)")}><input className={inputCls} value={(p.urgent_kinds || []).join(", ")} onChange={(e) => set(["urgent_kinds"], e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} /></Field>
          <Field label={L("সীমার বাইরে (কমা দিয়ে)", "Exempt kinds (comma separated)")}><input className={inputCls} value={(p.exempt_kinds || []).join(", ")} onChange={(e) => set(["exempt_kinds"], e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} /></Field>
        </div>
      </Section>
      <Section title={L("২৪ ঘণ্টার রুটিন — ব্যবহারকারীর সর্বোচ্চ সেটিং", "24-hour routine — user maximums")}>
        <div className="grid gap-3 sm:grid-cols-3">
          {num(["routine", "max_active_per_user"], L("সক্রিয় কাজ/ব্যবহারকারী", "Active items per user"), 1)}
          {num(["routine", "max_reminders_per_item"], L("রিমাইন্ডার/কাজ", "Reminders per item"), 1)}
          {num(["routine", "max_advance_reminders"], L("আগাম রিমাইন্ডার", "Advance reminders"))}
          {num(["routine", "min_repeat_minutes"], L("সর্বনিম্ন পুনরাবৃত্তি (মিনিট)", "Min repeat (min)"), 1)}
          {num(["routine", "max_followups"], L("সর্বোচ্চ ফলো-আপ", "Max follow-ups"))}
          {num(["routine", "min_followup_minutes"], L("ফলো-আপের সর্বনিম্ন ব্যবধান", "Min follow-up gap (min)"), 1)}
        </div>
      </Section>
      <div className="flex justify-end"><Button onClick={save} disabled={busy}>{L("নীতি সংরক্ষণ করুন", "Save policy")}</Button></div>
    </div>
  );
}

// ---------------------------------------------------------------- recovery: proposals, dead letters, decisions
function Recovery({ L, rpc }) {
  const { supabase } = useNamaz();
  const [acts, setActs] = useState(null);
  const [dead, setDead] = useState([]);
  const [dec, setDec] = useState([]);
  const load = useCallback(async () => {
    const [a, d, c] = await Promise.all([
      supabase.from("ce_actions").select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("ce_dead_letters").select("*").eq("status", "dead").order("created_at", { ascending: false }).limit(100),
      supabase.from("ce_decisions").select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    setActs(a.data || []); setDead(d.data || []); setDec(c.data || []);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);
  const decide = async (id, approve) => {
    try { const r = await rpc("ce_action_decide", { _id: id, _approve: approve }); toast.success(`${r.status}${r.error ? `: ${r.error}` : ""}`); load(); }
    catch (e) { toast.error(e.message); }
  };
  const handle = async (action) => {
    try { const n = await rpc("ce_dead_letter_handle", { _ids: dead.map((d) => d.job_id), _action: action }); toast.success(`${n}`); load(); }
    catch (e) { toast.error(e.message); }
  };
  const propose = async (action) => {
    try { await rpc("ce_action_propose", { _by: "admin", _action: action, _params: {}, _reason: "admin" }); load(); }
    catch (e) { toast.error(e.message); }
  };
  if (!acts) return <Spinner />;
  return (
    <div className="space-y-4">
      <Section title={L("প্রস্তাবিত কাজ (অনুমোদন ছাড়া কিছু চলে না)", "Proposed actions (nothing runs without approval)")}
        right={<div className="flex flex-wrap gap-2">{["release_stale_jobs", "run_health_check"].map((a) => <Button key={a} variant="ghost" onClick={() => propose(a)}>+ {a}</Button>)}</div>}>
        {acts.length === 0 ? <p className="text-sm text-gray-500">{L("কোনো প্রস্তাব নেই", "No proposals")}</p> : (
          <ul className="divide-y text-sm dark:divide-slate-800">{acts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><b>{a.action}</b> {Object.keys(a.params || {}).length ? <code className="text-xs">{JSON.stringify(a.params)}</code> : null}<br />
                <span className="text-xs text-gray-500">{a.proposed_by} · {when(a.created_at)} · {a.reason}</span>
                {a.result && <span className="block text-xs text-gray-500">{JSON.stringify(a.result)}</span>}</span>
              {a.status === "proposed" ? (
                <span className="flex gap-2"><Button onClick={() => decide(a.id, true)}><FiCheckCircle className="mr-1 inline" />{L("অনুমোদন", "Approve")}</Button><Button variant="ghost" onClick={() => decide(a.id, false)}>{L("বাতিল", "Reject")}</Button></span>
              ) : <span className="text-xs font-semibold">{a.status}</span>}
            </li>
          ))}</ul>
        )}
      </Section>
      <Section title={`${L("স্থায়ীভাবে ব্যর্থ বার্তা (Dead letters)", "Dead letters")} · ${dead.length}`}
        right={dead.length > 0 && <div className="flex gap-2"><Button onClick={() => handle("requeue")}>{L("সব আবার পাঠান", "Requeue all")}</Button><Button variant="ghost" onClick={() => handle("dismiss")}>{L("সরিয়ে দিন", "Dismiss")}</Button></div>}>
        {dead.length === 0 ? <p className="text-sm text-gray-500">{L("নেই", "None")}</p> : (
          <ul className="max-h-72 overflow-auto text-xs">{dead.map((d) => <li key={d.job_id} className="border-t py-1 dark:border-slate-800">{when(d.failed_at)} · {d.channel} · {d.kind} · {d.attempts}× · <span className="text-red-600">{d.last_error}</span></li>)}</ul>
        )}
      </Section>
      <Section title={L("সিদ্ধান্ত ও অডিট", "Decisions & audit")}>
        <ul className="max-h-96 overflow-auto text-xs">{dec.map((d) => (
          <li key={d.id} className="border-t py-1.5 dark:border-slate-800"><b>{d.source}</b> · {d.kind} · {when(d.created_at)} — {d.subject}{d.outcome ? ` → ${d.outcome}` : ""}
            {d.reasoning && <details><summary className="cursor-pointer text-gray-500">{L("বিস্তারিত", "Details")}</summary><p className="whitespace-pre-wrap">{d.reasoning}</p></details>}</li>
        ))}</ul>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- knowledge base
function Knowledge({ L }) {
  const { supabase } = useNamaz();
  const [docs, setDocs] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = useCallback(async () => { const { data } = await supabase.from("ce_knowledge_docs").select("*").order("slug"); setDocs(data || []); }, [supabase]);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    const row = { slug: edit.slug, title: edit.title, body: edit.body, audience: edit.audience || "both", is_active: edit.is_active !== false,
      tags: String(edit.tagsText ?? (edit.tags || []).join(", ")).split(",").map((s) => s.trim()).filter(Boolean) };
    const { error } = edit.id ? await supabase.from("ce_knowledge_docs").update(row).eq("id", edit.id) : await supabase.from("ce_knowledge_docs").insert(row);
    if (error) toast.error(error.message); else { toast.success(L("সংরক্ষিত", "Saved")); setEdit(null); load(); }
  };
  if (!docs) return <Spinner />;
  return (
    <Section title={L("জ্ঞানভান্ডার (দুই AI এখান থেকেই জানে)", "Knowledge base (both AIs read it)")} right={<Button onClick={() => setEdit({ slug: "", title: "", body: "", audience: "both" })}>+ {L("নতুন", "New")}</Button>}>
      {edit && (
        <div className="mb-4 space-y-2 rounded-xl border p-3 dark:border-slate-700">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="slug"><input className={inputCls} value={edit.slug} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, slug: e.target.value.toLowerCase() })} /></Field>
            <Field label={L("শিরোনাম", "Title")}><input className={inputCls} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label={L("কার জন্য", "Audience")}><select className={inputCls} value={edit.audience} onChange={(e) => setEdit({ ...edit, audience: e.target.value })}><option value="both">both</option><option value="central_engine">central_engine</option><option value="gemini_live">gemini_live</option></select></Field>
          </div>
          <Field label="tags"><input className={inputCls} value={edit.tagsText ?? (edit.tags || []).join(", ")} onChange={(e) => setEdit({ ...edit, tagsText: e.target.value })} /></Field>
          <textarea className={`${inputCls} min-h-[160px]`} value={edit.body} maxLength={20000} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
          <Toggle checked={edit.is_active !== false} onChange={(v) => setEdit({ ...edit, is_active: v })} label={L("সক্রিয়", "Active")} />
          <div className="flex gap-2"><Button onClick={save}>{L("সংরক্ষণ", "Save")}</Button><Button variant="ghost" onClick={() => setEdit(null)}>{L("বাতিল", "Cancel")}</Button></div>
        </div>
      )}
      <ul className="divide-y text-sm dark:divide-slate-800">{docs.map((d) => (
        <li key={d.id} className="flex items-start justify-between gap-2 py-2">
          <span><b>{d.title}</b> <span className="text-xs text-gray-500">{d.slug} · v{d.version} · {d.audience}{d.is_active ? "" : " · off"}</span><br /><span className="line-clamp-2 text-xs text-gray-600 dark:text-slate-400">{d.body}</span></span>
          <Button variant="ghost" onClick={() => setEdit(d)}>{L("সম্পাদনা", "Edit")}</Button>
        </li>
      ))}</ul>
    </Section>
  );
}

// ---------------------------------------------------------------- page
const TABS = [
  ["overview", "সারাংশ ও যাচাই", "Overview & checks"], ["ask", "প্রশ্ন ও ভয়েস", "Ask & voice"], ["network", "লাইভ নেটওয়ার্ক", "Live network"],
  ["bridge", "AI ব্রিজ", "AI bridge"], ["policy", "শিডিউলিং নীতি", "Scheduling policy"], ["recovery", "পুনরুদ্ধার ও অনুমোদন", "Recovery & approvals"], ["knowledge", "জ্ঞানভান্ডার", "Knowledge"],
];
export default function IntelligenceCenter() {
  const { supabase, lang } = useNamaz();
  const L = useCallback((bn, en) => (lang === "en" ? en : bn), [lang]);
  const rpc = useRpc(supabase);
  const [tab, setTab] = useState("overview");
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">{L("ইন্টেলিজেন্স সেন্টার", "Intelligence Center")}</h2>
        <p className="text-sm text-gray-500 dark:text-slate-400">{L("কেন্দ্রীয় ইঞ্জিন, Gemini Live এজেন্ট ও তাদের সংযোগ — সব বাস্তব পরিমাপ। যা মাপা যায় না তা NOT AVAILABLE।", "Central engine, Gemini Live agent and their links — real measurements only. Anything not measured shows NOT AVAILABLE.")}</p>
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-gray-200 p-1 dark:border-slate-700" role="tablist">
        {TABS.map(([k, bn, en]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-lg px-3 py-1.5 text-sm ${tab === k ? "bg-primary text-white" : "hover:bg-gray-100 dark:hover:bg-slate-800"}`}>{L(bn, en)}</button>
        ))}
      </div>
      {tab === "overview" && <Overview L={L} rpc={rpc} />}
      {tab === "ask" && <Ask L={L} lang={lang} />}
      {tab === "network" && <LiveNetwork L={L} rpc={rpc} />}
      {tab === "bridge" && <Bridge L={L} />}
      {tab === "policy" && <Policy L={L} rpc={rpc} />}
      {tab === "recovery" && <Recovery L={L} rpc={rpc} />}
      {tab === "knowledge" && <Knowledge L={L} />}
      <p className="flex items-center gap-1 text-[11px] text-gray-500"><FiAlertTriangle aria-hidden />{L("AI কোনো সেটিং নিজে বদলাতে পারে না; প্রস্তাব শুধু আপনার অনুমোদনে চলে এবং অডিট লগে থাকে।", "The AIs cannot change settings themselves; proposals run only after your approval and are audited.")}</p>
    </div>
  );
}
