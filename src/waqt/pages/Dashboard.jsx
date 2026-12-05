// HAFIZUL WAQT — today at a glance.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FaBell, FaCalendarCheck, FaCheckCircle, FaClock, FaHourglassHalf, FaMosque, FaPlus, FaStream, FaTimesCircle } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Bars, Card, Empty, Progress, Ring, Spinner, Stat, useNow, usePageTitle } from "../components/kit";
import { OccurrenceRow, colorOf } from "../components/Occurrence";
import PushCard from "../components/PushCard";
import QuickStart from "../components/QuickStart";
import DayBar from "../components/DayBar";
import { addDays, fmtClock, fmtDate, fmtDuration, numL } from "../lib/activities";
import { currentAndNext, dailySeries, freeGaps, summarize } from "../lib/stats";
import { usePrayerDay } from "../lib/usePrayerDay";

const KIND = {
  hw_before: { bn: "আগাম রিমাইন্ডার", en: "Advance reminder" },
  hw_start: { bn: "শুরুর সময়", en: "Start time" },
  hw_start_followup: { bn: "শুরু হয়েছে কি?", en: "Started yet?" },
  hw_snooze: { bn: "আবার মনে করানো", en: "Snoozed reminder" },
  hw_end: { bn: "শেষের প্রশ্ন", en: "End check-in" },
  hw_end_followup: { bn: "রিপোর্ট বাকি", en: "Report reminder" },
  hw_summary: { bn: "দিনের সারাংশ", en: "Daily summary" },
};

function countdownText(ms, lang) {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60), r = m % 60;
  if (lang === "bn") return h ? `${numL(h, lang)} ঘণ্টা ${numL(r, lang)} মিনিট` : `${numL(r, lang)} মিনিট`;
  return h ? `${h}h ${r}m` : `${r} min`;
}

export default function Dashboard() {
  const { profile, user } = useNamaz();
  const { todays, tz, today, activities, prefs, loading, activityById, fetchUpcomingJobs, fetchRange, version } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("আজ", "Today"));
  const now = useNow(1000);
  const minuteKey = Math.floor(now.getTime() / 60000);
  const sum = useMemo(() => summarize(todays, now), [todays, minuteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { active, next } = useMemo(() => currentAndNext(todays, now), [todays, minuteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const gaps = useMemo(() => freeGaps(todays, { date: today, timeZone: tz, wake: prefs.wake_time, sleep: prefs.sleep_time }), [todays, today, tz, prefs.wake_time, prefs.sleep_time]);
  const prayer = usePrayerDay(today, minuteKey);
  const [jobs, setJobs] = useState([]);
  const [week, setWeek] = useState([]);

  useEffect(() => { fetchUpcomingJobs(8).then(setJobs).catch(() => setJobs([])); }, [fetchUpcomingJobs, version, todays]);
  useEffect(() => {
    const from = addDays(today, -6);
    fetchRange(from, today).then((rows) => setWeek(dailySeries(rows, from, today, new Date()))).catch(() => setWeek([]));
  }, [fetchRange, today, version]);

  const sorted = useMemo(() => [...todays].sort((a, b) => new Date(a.planned_start) - new Date(b.planned_start)), [todays]);
  const name = profile?.full_name || user?.user_metadata?.full_name || "";
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }).format(now));
  const greet = hour < 5 ? L("শুভ রাত্রি", "Good night") : hour < 12 ? L("শুভ সকাল", "Good morning") : hour < 17 ? L("শুভ অপরাহ্ন", "Good afternoon") : hour < 20 ? L("শুভ সন্ধ্যা", "Good evening") : L("শুভ রাত্রি", "Good night");

  if (loading && !activities.length) return <div className="py-24 text-center"><Spinner /></div>;
  const nextA = next ? activityById.get(next.activity_id) : null;

  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-800 to-brand-950 p-5 text-white shadow-xl sm:p-7">
        <div className="pointer-events-none absolute -end-16 -top-16 h-56 w-56 rounded-full bg-gold-400/15 blur-2xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-0">
            <p className="text-sm text-emerald-100/85">{greet}{name ? `, ${name}` : ""}</p>
            <p className="mt-1 font-mono text-4xl font-bold tracking-tight sm:text-5xl" aria-live="off">{new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: tz }).format(now)}</p>
            <p className="mt-1 text-sm text-emerald-100/85">{fmtDate(today, lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · {tz}</p>
            {next && nextA && (
              <p className="mt-4 inline-flex flex-wrap items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-sm backdrop-blur">
                <FaClock className="text-gold-300" />{L("পরের কাজ", "Next")}: <b>{nextA.title}</b> · {fmtClock(next.planned_start, tz, lang)} · {L(`আর ${countdownText(new Date(next.planned_start) - now, lang)}`, `in ${countdownText(new Date(next.planned_start) - now, lang)}`)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-4">
            <Ring value={sum.completionPct} size={110} label={`${numL(sum.completionPct, lang)}%`} sub={L("আজ সম্পন্ন", "done today")} />
            <Link to="/app/schedule?new=1" className="btn h-11 min-h-0 rounded-xl border-0 bg-gold-400 px-4 text-brand-950 hover:bg-gold-300"><FaPlus />{L("নতুন কাজ", "New activity")}</Link>
          </div>
        </div>
      </section>

      <PushCard compact />
      {!activities.length && !prefs.onboarded && <QuickStart />}

      {/* Numbers */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat icon={<FaCheckCircle />} label={L("সম্পন্ন", "Completed")} value={numL(sum.completed, lang)} hint={sum.incomplete ? L(`${numL(sum.incomplete, lang)}টি আংশিক`, `${sum.incomplete} partial`) : null} />
        <Stat icon={<FaHourglassHalf />} tone="gold" label={L("বাকি", "Pending")} value={numL(sum.pending, lang)} hint={sum.delayed ? L(`${numL(sum.delayed, lang)}টি দেরিতে`, `${sum.delayed} delayed`) : null} />
        <Stat icon={<FaTimesCircle />} tone="red" label={L("মিস", "Missed")} value={numL(sum.missed, lang)} />
        <Stat icon={<FaCalendarCheck />} tone="sky" label={L("পরিকল্পিত সময়", "Planned")} value={fmtDuration(sum.plannedMinutes, lang)} />
        <Stat icon={<FaStream />} label={L("প্রকৃত কাজের সময়", "Actual productive")} value={fmtDuration(sum.actualMinutes, lang)} hint={L("আপনার রিপোর্ট অনুযায়ী", "from your reports")} />
        <Stat icon={<FaClock />} tone="slate" label={L("মোট কাজ", "Activities")} value={numL(sum.total, lang)} hint={sum.skipped ? L(`${numL(sum.skipped, lang)}টি বাদ`, `${sum.skipped} skipped`) : null} />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {active.length > 0 && (
            <Card className="border-brand-300 dark:border-brand-700">
              <h2 className="mb-3 flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand-500" /></span>{L("এখন চলছে", "Happening now")}</h2>
              <div className="space-y-2">{active.map((o) => <OccurrenceRow key={o.id} occ={o} now={now} />)}</div>
            </Card>
          )}

          <Card>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-semibold text-gray-900 dark:text-white">{L("আজকের ২৪ ঘণ্টা", "Today's 24 hours")}</h2>
              <Link to="/app/timeline" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">{L("পূর্ণ টাইমলাইন", "Full timeline")} →</Link>
            </div>
            <DayBar occs={todays} date={today} now={now} prayers={prayer.list} />
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-slate-400">
              <span>{L("সময়ের ব্যবহার", "Time used")}: {numL(sum.timePct, lang)}%</span>
              {gaps.length > 0 && <span>{L("খালি সময়", "Free time")}: {fmtDuration(gaps.reduce((t, g) => t + g.minutes, 0), lang)} ({numL(gaps.length, lang)} {L("টুকরো", "blocks")})</span>}
              {prayer.list.length > 0 && <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rotate-45 bg-gold-500" />{L("নামাজ", "Prayer")}</span>}
            </div>
          </Card>

          <Card>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-semibold text-gray-900 dark:text-white">{L("আজকের সময়সূচি", "Today's schedule")}</h2>
              <Link to="/app/schedule" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">{L("সব কাজ", "All activities")} →</Link>
            </div>
            {sorted.length ? (
              <div className="space-y-2">{sorted.map((o) => <OccurrenceRow key={o.id} occ={o} now={now} />)}</div>
            ) : (
              <Empty icon={<FaCalendarCheck />} title={L("আজ কোনো কাজ নেই", "Nothing planned today")}
                action={<Link to="/app/schedule?new=1" className="btn btn-primary btn-sm rounded-xl text-white"><FaPlus />{L("কাজ যোগ করুন", "Add an activity")}</Link>}>
                {L("কাজ যোগ করলে আগে থেকে, শুরুতে ও শেষে রিমাইন্ডার পাবেন।", "Add an activity to get reminders before, at the start and at the end.")}
              </Empty>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <h2 className="mb-3 flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><FaBell className="text-gold-500" />{L("আসন্ন নোটিফিকেশন", "Upcoming notifications")}</h2>
            {jobs.length ? (
              <ul className="space-y-2">
                {jobs.map((j) => (
                  <li key={j.id} className="flex items-start gap-3 text-sm">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(activityById.get(j.payload?.activity_id)) }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-gray-800 dark:text-slate-100">{j.payload?.title || KIND[j.kind]?.[lang]}</p>
                      <p className="text-xs text-gray-500 dark:text-slate-400">{KIND[j.kind]?.[lang]}{j.payload?.step && j.payload?.total > 1 ? ` ${numL(j.payload.step, lang)}/${numL(j.payload.total, lang)}` : ""} · {j.channel === "push" ? L("ডিভাইস", "Device") : j.channel === "in_app" ? L("ইনবক্স", "Inbox") : L("ইমেইল", "Email")}</p>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-gray-600 dark:text-slate-300">{fmtClock(j.scheduled_at, tz, lang)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-gray-500 dark:text-slate-400">{L("পরবর্তী কয়েক ঘণ্টায় কোনো নোটিফিকেশন নেই।", "No notifications in the next few hours.")}</p>}
            <Link to="/app/notifications" className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">{L("নোটিফিকেশন সেটিংস ও লগ", "Notification settings & log")} →</Link>
          </Card>

          <Card>
            <h2 className="mb-3 flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><FaMosque className="text-brand-600" />{L("নামাজ", "Prayer")}</h2>
            {prayer.next ? (
              <>
                <p className="text-sm text-gray-500 dark:text-slate-400">{L("পরের ওয়াক্ত", "Next prayer")}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{prayer.next.label} <span className="text-base font-medium text-gray-500">{fmtClock(prayer.next.time, tz, lang)}</span></p>
                <p className="text-xs text-gray-500">{L(`আর ${countdownText(prayer.next.time - now, lang)}`, `in ${countdownText(prayer.next.time - now, lang)}`)}</p>
                <div className="mt-3 grid grid-cols-5 gap-1 text-center text-[11px]">
                  {prayer.list.map((p) => (
                    <div key={p.key} className={`rounded-lg px-1 py-1.5 ${prayer.next.prayer === p.key && prayer.next.date === today ? "bg-brand-700 text-white" : "bg-gray-50 dark:bg-slate-900"}`}>
                      <div className="font-semibold">{p.label}</div><div className="opacity-80">{fmtClock(p.time, tz, lang)}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : <p className="text-sm text-gray-500">{L("অবস্থান বেছে নিলে নামাজের সময় দেখাবে।", "Pick a location to see prayer times.")}</p>}
            <Link to="/namaz" className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">{L("নামাজ মডিউল খুলুন", "Open the prayer module")} →</Link>
          </Card>

          <Card>
            <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold text-gray-900 dark:text-white">{L("গত ৭ দিন", "Last 7 days")}</h2><Link to="/app/analytics" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">{L("বিশ্লেষণ", "Analytics")} →</Link></div>
            <Bars height={110} data={week.map((d) => ({ key: d.date, label: fmtDate(d.date, lang, { weekday: "short" }), value: d.completionPct }))} format={(v) => `${v}%`} />
            <div className="mt-3 space-y-1.5">
              <div className="flex justify-between text-xs text-gray-500"><span>{L("সময়মতো সম্পন্ন (সপ্তাহ)", "Completion (week)")}</span><span>{numL(week.length ? Math.round(week.reduce((t, d) => t + d.completionPct, 0) / Math.max(1, week.filter((d) => d.total).length)) : 0, lang)}%</span></div>
              <Progress value={week.length ? week.reduce((t, d) => t + d.completionPct, 0) / Math.max(1, week.filter((d) => d.total).length) : 0} />
            </div>
          </Card>

          {gaps.length > 0 && (
            <Card>
              <h2 className="mb-2 font-semibold text-gray-900 dark:text-white">{L("আজকের খালি সময়", "Free time today")}</h2>
              <ul className="space-y-1.5 text-sm">
                {gaps.slice(0, 5).map((g) => (
                  <li key={g.start.toISOString()} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-gray-600 dark:text-slate-300">{fmtClock(g.start, tz, lang)} – {fmtClock(g.end, tz, lang)}</span>
                    <Badge tone="gold">{fmtDuration(g.minutes, lang)}</Badge>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-gray-500">{L("এই সময়ে কিছু পরিকল্পনা করতে চাইলে নতুন কাজ যোগ করুন।", "Add an activity to put this time to use.")}</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
