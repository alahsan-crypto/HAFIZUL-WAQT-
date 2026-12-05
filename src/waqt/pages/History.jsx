// HAFIZUL WAQT — the complete record: every planned activity, what happened, the answers.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FaDownload, FaHistory } from "react-icons/fa";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Button, Card, Empty, Field, PageHeader, Spinner, inputCls, usePageTitle } from "../components/kit";
import { StatusBadge, colorOf } from "../components/Occurrence";
import { addDays, fmtClock, fmtDate, fmtDuration, localDate, numL, questionLabel } from "../lib/activities";
import { STATUS, liveStatus, summarize } from "../lib/stats";

const csvCell = (v) => {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export default function History() {
  const { today, tz, fetchRange, fetchFeedback, fetchAllActivities, version } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("ইতিহাস", "History"));
  const [from, setFrom] = useState(addDays(today, -13));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState("");
  const [actId, setActId] = useState("");
  const [rows, setRows] = useState(null);
  const [fb, setFb] = useState(new Map());
  const [acts, setActs] = useState(new Map());

  useEffect(() => {
    let alive = true;
    setRows(null);
    (async () => {
      try {
        const lo = from <= to ? from : to, hi = from <= to ? to : from;
        if (addDays(lo, 366) < hi) throw new Error("range");
        const [r, a] = await Promise.all([fetchRange(lo, hi), fetchAllActivities()]);
        const f = await fetchFeedback(r.map((o) => o.id));
        if (!alive) return;
        setRows(r.filter((o) => new Date(o.planned_start) <= new Date() || o.status !== "scheduled"));
        setActs(new Map(a.map((x) => [x.id, x])));
        setFb(new Map(f.map((x) => [x.occurrence_id, x])));
      } catch { if (alive) setRows([]); }
    })();
    return () => { alive = false; };
  }, [from, to, fetchRange, fetchFeedback, fetchAllActivities, version]);

  const now = new Date();
  const list = useMemo(() => (rows || [])
    .filter((o) => (status ? liveStatus(o, now) === status : true))
    .filter((o) => (actId ? o.activity_id === actId : true))
    .sort((a, b) => new Date(b.planned_start) - new Date(a.planned_start)), [rows, status, actId]); // eslint-disable-line react-hooks/exhaustive-deps
  const byDay = useMemo(() => {
    const m = new Map();
    for (const o of list) { if (!m.has(o.occurrence_date)) m.set(o.occurrence_date, []); m.get(o.occurrence_date).push(o); }
    return [...m.entries()];
  }, [list]);
  const sum = useMemo(() => summarize(list, now), [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    const head = ["date", "activity", "category", "planned_start", "planned_end", "status", "start_response", "actual_start", "actual_end", "actual_minutes", "rescheduled", "completed", "understanding", "learned", "answers"];
    const lines = [head.join(",")];
    for (const o of [...list].reverse()) {
      const a = acts.get(o.activity_id); const f = fb.get(o.id);
      lines.push([o.occurrence_date, a?.title, a?.category, o.planned_start, o.planned_end, liveStatus(o, now), o.start_response, o.actual_start, o.actual_end, o.actual_minutes, o.rescheduled, f?.completed, f?.understanding, f?.learned, f?.answers].map(csvCell).join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url; el.download = `hafizul-waqt-history-${from}-to-${to}.csv`; el.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const fmtAnswer = (v) => (typeof v === "boolean" ? (v ? L("হ্যাঁ", "Yes") : L("না", "No")) : String(v));

  return (
    <div className="space-y-5">
      <PageHeader icon={<FaHistory />} title={L("কাজের ইতিহাস", "Activity history")} subtitle={L("পরিকল্পনা, প্রকৃত সময় ও আপনার উত্তর", "Plans, actual time and your answers")}
        actions={<Button variant="outline" onClick={exportCsv} disabled={!list.length}><FaDownload />CSV</Button>} />

      <Card className="!p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={L("শুরু", "From")}><input type="date" className={inputCls} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label={L("শেষ", "To")}><input type="date" className={inputCls} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
          <Field label={L("অবস্থা", "Status")}>
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{L("সব", "All")}</option>
              {["completed", "incomplete", "missed", "unreported", "skipped", "delayed", "awaiting", "active"].map((k) => <option key={k} value={k}>{STATUS[k][lang]}</option>)}
            </select>
          </Field>
          <Field label={L("কাজ", "Activity")}>
            <select className={inputCls} value={actId} onChange={(e) => setActId(e.target.value)}>
              <option value="">{L("সব কাজ", "All activities")}</option>
              {[...acts.values()].sort((a, b) => a.title.localeCompare(b.title)).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          </Field>
        </div>
        {rows && <p className="mt-3 text-xs text-gray-500">{L(`${numL(list.length, lang)}টি · সম্পন্ন ${numL(sum.completed, lang)} · মিস ${numL(sum.missed, lang)} · প্রকৃত ${fmtDuration(sum.actualMinutes, lang)}`, `${list.length} items · ${sum.completed} completed · ${sum.missed} missed · ${fmtDuration(sum.actualMinutes, lang)} actual`)}</p>}
      </Card>

      {rows === null ? <div className="py-16 text-center"><Spinner /></div> : !byDay.length ? (
        <Empty icon={<FaHistory />} title={L("এই সময়ে কোনো রেকর্ড নেই", "No records in this range")} />
      ) : byDay.map(([day, items]) => (
        <section key={day}>
          <h2 className="mb-2 text-sm font-semibold text-gray-700 dark:text-slate-200">{fmtDate(day, lang, { weekday: "long", day: "numeric", month: "long", year: day.slice(0, 4) !== localDate(new Date(), tz).slice(0, 4) ? "numeric" : undefined })}</h2>
          <div className="space-y-2">
            {items.map((o) => {
              const a = acts.get(o.activity_id); const f = fb.get(o.id);
              const qs = a?.questions || [];
              const answers = f ? Object.entries(f.answers || {}).filter(([, v]) => v !== "" && v != null) : [];
              return (
                <Link key={o.id} to={`/routine/checkin/${o.id}`} className="block rounded-2xl border border-gray-200/80 bg-white p-3.5 transition hover:shadow-md dark:border-slate-700 dark:bg-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(a) }} />
                    <span className="font-semibold text-gray-900 dark:text-white">{a?.title || L("(মুছে ফেলা)", "(deleted)")}</span>
                    <StatusBadge status={liveStatus(o, now)} />
                    <span className="ms-auto font-mono text-xs text-gray-500">{fmtClock(o.planned_start, tz, lang)}–{fmtClock(o.planned_end, tz, lang)}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">
                    {o.actual_start ? L(`প্রকৃত: ${fmtClock(o.actual_start, tz, lang)}–${o.actual_end ? fmtClock(o.actual_end, tz, lang) : "…"}`, `Actual: ${fmtClock(o.actual_start, tz, lang)}–${o.actual_end ? fmtClock(o.actual_end, tz, lang) : "…"}`) : L("প্রকৃত সময় জানানো হয়নি", "No actual time reported")}
                    {o.actual_minutes != null && ` · ${fmtDuration(o.actual_minutes, lang)}`}
                    {f?.understanding && ` · ${L("বোঝা", "understanding")} ${numL(f.understanding, lang)}/5`}
                  </p>
                  {(answers.length > 0 || f?.learned) && (
                    <dl className="mt-2 grid gap-x-4 gap-y-1 rounded-xl bg-gray-50 p-2.5 text-xs dark:bg-slate-900 sm:grid-cols-2">
                      {answers.map(([k, v]) => {
                        const q = qs.find((x) => x.id === k);
                        return <div key={k}><dt className="inline text-gray-500">{q ? questionLabel(q, lang) : k === "reason" ? L("কারণ", "Reason") : k}: </dt><dd className="inline font-medium text-gray-800 dark:text-slate-100">{fmtAnswer(v)}</dd></div>;
                      })}
                      {f?.learned && <div className="sm:col-span-2"><dt className="inline text-gray-500">{L("শিখেছি", "Learned")}: </dt><dd className="inline font-medium text-gray-800 dark:text-slate-100">{f.learned}</dd></div>}
                    </dl>
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
