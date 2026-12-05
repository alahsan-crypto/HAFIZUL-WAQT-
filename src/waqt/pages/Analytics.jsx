// HAFIZUL WAQT — weekly and monthly productivity, from the user's own reports.
import { useEffect, useMemo, useState } from "react";
import { FaChartLine, FaFire } from "react-icons/fa";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Bars, Card, Empty, PageHeader, Progress, Spinner, Stat, usePageTitle } from "../components/kit";
import { colorOf } from "../components/Occurrence";
import { CATEGORY, WEEKDAYS, addDays, fmtDate, fmtDuration, localTime, numL, weekday } from "../lib/activities";
import { byActivity, byCategory, dailySeries, rangeFor, streak, summarize, variance } from "../lib/stats";

export default function Analytics() {
  const { tz, fetchRange, fetchAllActivities, version } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("বিশ্লেষণ", "Analytics"));
  const [period, setPeriod] = useState("week");
  const [rows, setRows] = useState(null);
  const [acts, setActs] = useState(new Map());
  const { from, to } = useMemo(() => rangeFor(period === "quarter" ? "month" : period, tz), [period, tz]);
  const realFrom = period === "quarter" ? addDays(to, -89) : from;

  useEffect(() => {
    let alive = true;
    setRows(null);
    Promise.all([fetchRange(realFrom, to), fetchAllActivities()]).then(([r, a]) => {
      if (!alive) return;
      setRows(r); setActs(new Map(a.map((x) => [x.id, x])));
    }).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [realFrom, to, fetchRange, fetchAllActivities, version]);

  const now = new Date();
  const data = useMemo(() => {
    if (!rows) return null;
    const past = rows.filter((o) => new Date(o.planned_start) <= now);
    const series = dailySeries(rows, realFrom, to, now);
    const total = summarize(past, now);
    const cats = byCategory(past, acts, now);
    const perAct = byActivity(past, acts, now);
    const delays = past.map(variance).filter((v) => v.startDelay != null).map((v) => v.startDelay);
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, done: 0, total: 0 }));
    const wd = Array.from({ length: 7 }, (_, d) => ({ d, done: 0, total: 0 }));
    for (const o of past) {
      if (o.status === "skipped") continue;
      const h = Number(localTime(new Date(o.planned_start), tz).slice(0, 2));
      const d = weekday(o.occurrence_date);
      hours[h].total++; wd[d].total++;
      if (o.status === "completed") { hours[h].done++; wd[d].done++; }
    }
    return { series, total, cats, perAct, delays, hours, wd, streak: streak(series) };
  }, [rows, acts, realFrom, to, tz]); // eslint-disable-line react-hooks/exhaustive-deps

  const periods = [["week", L("৭ দিন", "7 days")], ["month", L("৩০ দিন", "30 days")], ["quarter", L("৯০ দিন", "90 days")]];
  const avgDelay = data?.delays.length ? Math.round(data.delays.reduce((a, b) => a + b, 0) / data.delays.length) : null;
  const activeDays = data?.series.filter((d) => d.total).length || 0;

  return (
    <div className="space-y-5">
      <PageHeader icon={<FaChartLine />} title={L("উৎপাদনশীলতা বিশ্লেষণ", "Productivity analytics")} subtitle={`${fmtDate(realFrom, lang)} – ${fmtDate(to, lang)}`}
        actions={(
          <div className="join">
            {periods.map(([k, label]) => <button key={k} type="button" className={`btn join-item btn-sm ${period === k ? "btn-primary text-white" : ""}`} onClick={() => setPeriod(k)}>{label}</button>)}
          </div>
        )} />

      {!data ? <div className="py-20 text-center"><Spinner /></div> : !data.total.total ? (
        <Empty icon={<FaChartLine />} title={L("এখনো যথেষ্ট তথ্য নেই", "Not enough data yet")}>{L("কাজ শেষে রিপোর্ট দিলে এখানে আপনার অগ্রগতি দেখাবে।", "Your progress appears here as you report on your activities.")}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label={L("সম্পন্নের হার", "Completion rate")} value={`${numL(data.total.completionPct, lang)}%`} hint={L(`${numL(data.total.completed, lang)}/${numL(data.total.total - data.total.skipped, lang)} কাজ`, `${data.total.completed}/${data.total.total - data.total.skipped} activities`)} />
            <Stat tone="sky" label={L("প্রকৃত কাজের সময়", "Actual productive time")} value={fmtDuration(data.total.actualMinutes, lang)} hint={L(`পরিকল্পিত ${fmtDuration(data.total.plannedMinutes, lang)}`, `planned ${fmtDuration(data.total.plannedMinutes, lang)}`)} />
            <Stat tone="gold" label={L("দৈনিক গড়", "Daily average")} value={fmtDuration(activeDays ? data.total.actualMinutes / activeDays : 0, lang)} />
            <Stat tone="red" label={L("মিস", "Missed")} value={numL(data.total.missed, lang)} hint={data.total.incomplete ? L(`${numL(data.total.incomplete, lang)}টি অসম্পূর্ণ`, `${data.total.incomplete} incomplete`) : null} />
            <Stat tone="slate" label={L("গড় দেরি", "Avg. delay")} value={avgDelay == null ? "—" : `${numL(avgDelay, lang)} ${L("মি.", "min")}`} hint={data.total.rescheduled ? L(`${numL(data.total.rescheduled, lang)}টি সরানো`, `${data.total.rescheduled} moved`) : null} />
            <Stat icon={<FaFire />} tone="gold" label={L("ধারাবাহিকতা", "Streak")} value={L(`${numL(data.streak, lang)} দিন`, `${data.streak} days`)} hint={L("≥৮০% সম্পন্ন", "≥80% done")} />
          </div>

          <Card>
            <h2 className="mb-1 font-semibold text-gray-900 dark:text-white">{L("প্রতিদিনের সম্পন্নের হার", "Daily completion")}</h2>
            <p className="mb-3 text-xs text-gray-500">{L("সবুজ = সম্পন্ন %", "Green = completion %")}</p>
            <Bars data={data.series.map((d) => ({ key: d.date, label: period === "week" ? fmtDate(d.date, lang, { weekday: "short" }) : fmtDate(d.date, lang, { day: "numeric" }), value: d.completionPct }))} format={(v) => `${v}%`} />
          </Card>

          <Card>
            <h2 className="mb-1 font-semibold text-gray-900 dark:text-white">{L("পরিকল্পিত বনাম প্রকৃত সময় (ঘণ্টা)", "Planned vs actual hours")}</h2>
            <p className="mb-3 text-xs text-gray-500">{L("সোনালি = পরিকল্পিত, সবুজ = প্রকৃত", "Gold = planned, green = actual")}</p>
            <Bars second="planned" data={data.series.map((d) => ({ key: d.date, label: period === "week" ? fmtDate(d.date, lang, { weekday: "short" }) : fmtDate(d.date, lang, { day: "numeric" }), value: Math.round(d.actualMinutes / 6) / 10, planned: Math.round(d.plannedMinutes / 6) / 10 }))} format={(v) => `${v}h`} />
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{L("ধরন অনুযায়ী", "By category")}</h2>
              <ul className="space-y-3">
                {data.cats.map((c) => (
                  <li key={c.category}>
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2 font-medium"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CATEGORY[c.category]?.color }} />{CATEGORY[c.category]?.[lang] || c.category}</span>
                      <span className="text-xs text-gray-500">{fmtDuration(c.actualMinutes, lang)} / {fmtDuration(c.plannedMinutes, lang)} · {numL(c.completionPct, lang)}%</span>
                    </div>
                    <Progress value={c.completionPct} />
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{L("কাজ অনুযায়ী নির্ভরযোগ্যতা", "Reliability by activity")}</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-start text-xs text-gray-500"><th className="pb-2 text-start">{L("কাজ", "Activity")}</th><th className="pb-2">{L("সম্পন্ন", "Done")}</th><th className="pb-2">{L("মিস", "Missed")}</th><th className="pb-2 text-end">%</th></tr></thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
                    {data.perAct.slice(0, 12).map((r) => (
                      <tr key={r.id}>
                        <td className="py-2"><span className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(r.activity) }} /><span className="truncate">{r.activity?.title || L("(মুছে ফেলা)", "(deleted)")}</span></span></td>
                        <td className="py-2 text-center">{numL(r.completed, lang)}</td>
                        <td className="py-2 text-center">{numL(r.missed, lang)}</td>
                        <td className={`py-2 text-end font-semibold ${r.completionPct >= 80 ? "text-green-600" : r.completionPct >= 50 ? "text-amber-600" : "text-red-600"}`}>{numL(r.completionPct, lang)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <h2 className="mb-1 font-semibold text-gray-900 dark:text-white">{L("কোন সময়ে সবচেয়ে বেশি সম্পন্ন হয়", "When you follow through best")}</h2>
              <p className="mb-3 text-xs text-gray-500">{L("শুরুর ঘণ্টা অনুযায়ী সম্পন্নের হার", "Completion rate by start hour")}</p>
              <Bars height={110} data={data.hours.filter((x) => x.total).map((x) => ({ key: x.h, label: numL(String(x.h).padStart(2, "0"), lang), value: Math.round((x.done / x.total) * 100) }))} format={(v) => `${v}%`} />
            </Card>

            <Card>
              <h2 className="mb-1 font-semibold text-gray-900 dark:text-white">{L("সপ্তাহের দিন অনুযায়ী", "By weekday")}</h2>
              <p className="mb-3 text-xs text-gray-500">{L("কোন দিনে সময়সূচি বেশি মানা হয়", "Which days you keep your plan")}</p>
              <Bars height={110} color="bg-gold-500" data={data.wd.map((x) => ({ key: x.d, label: WEEKDAYS[lang === "en" ? "en" : "bn"][x.d], value: x.total ? Math.round((x.done / x.total) * 100) : 0 }))} format={(v) => `${v}%`} />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
