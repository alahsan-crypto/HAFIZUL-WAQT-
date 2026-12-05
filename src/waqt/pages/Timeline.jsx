// HAFIZUL WAQT — one day, hour by hour: planned vs actual, free time, prayers.
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FaChevronLeft, FaChevronRight, FaMosque, FaPlus, FaStream } from "react-icons/fa";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Button, Card, Empty, PageHeader, Spinner, Stat, inputCls, useNow, usePageTitle } from "../components/kit";
import { OccurrenceRow } from "../components/Occurrence";
import DayBar from "../components/DayBar";
import { addDays, fmtClock, fmtDate, fmtDuration, localTime, numL } from "../lib/activities";
import { freeGaps, summarize, variance } from "../lib/stats";
import { usePrayerDay } from "../lib/usePrayerDay";

export default function Timeline() {
  const { today, tz, prefs, fetchRange, version, occurrences } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("টাইমলাইন", "Timeline"));
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") || "") ? params.get("date") : today;
  const setDate = (d) => setParams(d === today ? {} : { date: d }, { replace: true });
  const now = useNow(30000);
  const [rows, setRows] = useState(null);
  const prayer = usePrayerDay(date);

  useEffect(() => {
    let alive = true;
    setRows(null);
    fetchRange(date, date).then((r) => alive && setRows(r)).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [date, fetchRange, version, occurrences]);

  const occs = useMemo(() => rows || [], [rows]);
  const sum = useMemo(() => summarize(occs, now), [occs, now]);
  const gaps = useMemo(() => freeGaps(occs, { date, timeZone: tz, wake: prefs.wake_time, sleep: prefs.sleep_time }), [occs, date, tz, prefs.wake_time, prefs.sleep_time]);

  // One ordered stream: activities, free stretches and prayer times.
  const stream = useMemo(() => {
    const items = [
      ...occs.map((o) => ({ type: "occ", at: new Date(o.planned_start), o })),
      ...gaps.map((g) => ({ type: "gap", at: g.start, g })),
      ...prayer.list.map((p) => ({ type: "prayer", at: p.time, p })),
    ];
    return items.sort((a, b) => a.at - b.at);
  }, [occs, gaps, prayer.list]);

  const delays = occs.map(variance).filter((v) => v.startDelay != null);
  const avgDelay = delays.length ? Math.round(delays.reduce((t, v) => t + v.startDelay, 0) / delays.length) : null;

  return (
    <div className="space-y-5">
      <PageHeader icon={<FaStream />} title={L("দৈনিক টাইমলাইন", "Daily timeline")} subtitle={L("পরিকল্পনা বনাম বাস্তব — আপনার নিজের উত্তর অনুযায়ী", "Planned vs actual — based on your own answers")}
        actions={(
          <div className="flex items-center gap-1.5">
            <Button variant="outline" className="!px-3" onClick={() => setDate(addDays(date, -1))} aria-label={L("আগের দিন", "Previous day")}><FaChevronLeft /></Button>
            <input type="date" className={`${inputCls} w-auto`} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label={L("তারিখ", "Date")} />
            <Button variant="outline" className="!px-3" onClick={() => setDate(addDays(date, 1))} aria-label={L("পরের দিন", "Next day")}><FaChevronRight /></Button>
            {date !== today && <Button variant="ghost" onClick={() => setDate(today)}>{L("আজ", "Today")}</Button>}
          </div>
        )} />

      <Card>
        <p className="mb-3 font-semibold text-gray-900 dark:text-white">{fmtDate(date, lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        <DayBar occs={occs} date={date} now={now} prayers={prayer.list} />
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={L("সম্পন্ন", "Completed")} value={`${numL(sum.completed, lang)}/${numL(sum.total - sum.skipped, lang)}`} hint={`${numL(sum.completionPct, lang)}%`} />
        <Stat tone="sky" label={L("পরিকল্পিত / প্রকৃত", "Planned / actual")} value={`${fmtDuration(sum.plannedMinutes, lang)}`} hint={`${L("প্রকৃত", "actual")} ${fmtDuration(sum.actualMinutes, lang)}`} />
        <Stat tone="gold" label={L("খালি সময়", "Unused time")} value={fmtDuration(gaps.reduce((t, g) => t + g.minutes, 0), lang)} hint={`${prefs.wake_time?.slice(0, 5)}–${prefs.sleep_time?.slice(0, 5)}`} />
        <Stat tone={avgDelay > 5 ? "red" : "slate"} label={L("গড় দেরিতে শুরু", "Avg. start delay")} value={avgDelay == null ? "—" : `${numL(avgDelay, lang)} ${L("মি.", "min")}`} hint={sum.rescheduled ? L(`${numL(sum.rescheduled, lang)}টি সরানো`, `${sum.rescheduled} moved`) : null} />
      </div>

      <Card>
        {rows === null ? <div className="py-10 text-center"><Spinner /></div>
          : !stream.length ? (
            <Empty icon={<FaStream />} title={L("এই দিনে কিছু নেই", "Nothing on this day")}
              action={<Link to={`/routine/schedule?new=1&date=${date}`} className="btn btn-primary btn-sm rounded-xl text-white"><FaPlus />{L("কাজ যোগ করুন", "Add an activity")}</Link>}>
              {date > addDays(today, 2) ? L("ভবিষ্যতের দিনগুলো আগের দিন থেকে স্বয়ংক্রিয়ভাবে পরিকল্পিত হয়।", "Future days are planned automatically as they approach.") : null}
            </Empty>
          ) : (
            <ol className="relative space-y-3 border-s-2 border-dashed border-gray-200 ps-5 dark:border-slate-700">
              {stream.map((it) => {
                if (it.type === "prayer") {
                  return (
                    <li key={`p-${it.p.key}`} className="relative">
                      <span className="absolute -start-[27px] top-1.5 grid h-3.5 w-3.5 rotate-45 place-items-center bg-sky-500" />
                      <p className="flex items-center gap-2 text-sm font-medium text-sky-600 dark:text-sky-300"><FaMosque />{it.p.label} <span className="font-mono text-xs">{fmtClock(it.p.time, tz, lang)}</span></p>
                    </li>
                  );
                }
                if (it.type === "gap") {
                  return (
                    <li key={`g-${it.g.start.toISOString()}`} className="relative">
                      <span className="absolute -start-[25px] top-2 h-2.5 w-2.5 rounded-full border-2 border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800" />
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-500 dark:bg-slate-900 dark:text-slate-400">
                        <span className="font-mono text-xs">{fmtClock(it.g.start, tz, lang)} – {fmtClock(it.g.end, tz, lang)}</span>
                        <Badge tone="gold">{L("খালি", "Free")} {fmtDuration(it.g.minutes, lang)}</Badge>
                        {date >= today && <Link to={`/routine/schedule?new=1&date=${date}&time=${localTime(it.g.start, tz)}`} className="ms-auto text-xs font-medium text-blue-700 hover:underline dark:text-blue-200">+ {L("এখানে কাজ যোগ", "Plan something")}</Link>}
                      </div>
                    </li>
                  );
                }
                const v = variance(it.o);
                return (
                  <li key={it.o.id} className="relative">
                    <span className="absolute -start-[26px] top-4 h-3 w-3 rounded-full bg-blue-600 ring-4 ring-white dark:ring-slate-800" />
                    <OccurrenceRow occ={it.o} now={now} />
                    {(v.startDelay != null || v.durationDiff != null) && (
                      <p className="mt-1 ps-4 text-xs text-gray-500 dark:text-slate-400">
                        {v.startDelay != null && (v.startDelay > 0 ? L(`${numL(v.startDelay, lang)} মি. দেরিতে শুরু`, `Started ${v.startDelay} min late`) : v.startDelay < 0 ? L(`${numL(-v.startDelay, lang)} মি. আগে শুরু`, `Started ${-v.startDelay} min early`) : L("সময়মতো শুরু", "Started on time"))}
                        {v.startDelay != null && v.durationDiff != null && " · "}
                        {v.durationDiff != null && (v.durationDiff >= 0 ? L(`পরিকল্পনার চেয়ে ${numL(v.durationDiff, lang)} মি. বেশি`, `${v.durationDiff} min more than planned`) : L(`পরিকল্পনার চেয়ে ${numL(-v.durationDiff, lang)} মি. কম`, `${-v.durationDiff} min less than planned`))}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
      </Card>
    </div>
  );
}
