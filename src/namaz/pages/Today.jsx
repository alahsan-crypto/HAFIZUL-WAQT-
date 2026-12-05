import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FaMapMarkerAlt, FaMoon } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { Card, Notice, SectionTitle, useNow } from "../components/ui";
import { ALL_TIMES, computeDay, currentPrayer, nextPrayer, zonedDateString } from "../lib/prayer";
import { clock, countdown, hijriLabel, longDate, prayerLabel } from "../lib/format";
import { localNumber } from "../i18n";
import { FALLBACK_METHODS } from "../data/methods";
import JamaatToday from "../components/JamaatToday";
import AttendanceToday from "../components/AttendanceToday";
import OneTapReminder from "../components/OneTapReminder";
import { useJamaat } from "../hooks/useJamaat";

const Today = () => {
  const { t, lang, activeLocation, locationChosen, prayerOpts, timeZone, settings, supabase } = useNamaz();
  const now = useNow(1000);
  const today = zonedDateString(now, timeZone);
  const times = useMemo(() => computeDay({ ...prayerOpts, date: today }), [prayerOpts, today]);
  const minuteKey = Math.floor(now.getTime() / 60000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const next = useMemo(() => nextPrayer(prayerOpts, new Date()), [prayerOpts, minuteKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const current = useMemo(() => currentPrayer(prayerOpts, new Date()), [prayerOpts, minuteKey]);
  const [announcements, setAnnouncements] = useState([]);
  const [methods, setMethods] = useState(FALLBACK_METHODS);
  const jamaat = useJamaat(today);

  useEffect(() => {
    if (!supabase) return;
    supabase.from("announcements").select("*").eq("is_published", true).order("starts_at", { ascending: false }).limit(3)
      .then(({ data }) => setAnnouncements(data || []));
    supabase.from("prayer_calculation_methods").select("code,name_en,name_bn,fajr_angle,isha_angle").then(({ data }) => { if (data?.length) setMethods(data); });
  }, [supabase]);

  const method = methods.find((m) => m.code === settings.method_code);
  const methodName = method ? (lang === "bn" ? method.name_bn : method.name_en) : settings.method_code;
  const angle = (v) => (v === null || v === undefined || v === "" ? "—" : `${localNumber(Number(v), lang)}°`);
  const fajrA = angle(settings.fajr_angle ?? method?.fajr_angle);
  const ishaA = settings.isha_angle == null && method?.isha_angle == null && method ? "90 min" : angle(settings.isha_angle ?? method?.isha_angle);
  const placeName = activeLocation.label || [activeLocation.city, activeLocation.country].filter(Boolean).join(", ");

  return (
    <>
      {!locationChosen && (
        <Notice tone="gold" action={<Link to="/namaz/notifications" className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white">{t("chooseLocation")}</Link>}>
          {t("defaultLocationNotice")}
        </Notice>
      )}

      <OneTapReminder jamaat={jamaat} />

      <section className="rounded-3xl bg-gradient-to-br from-[#0B6B57] to-[#053B33] p-6 text-white shadow-lg sm:p-8" aria-live="polite">
        <div className="flex flex-wrap justify-between gap-6">
          <div>
            <p className="text-sm opacity-90">{t("nextPrayer")}</p>
            <p className="mt-1 text-4xl font-bold sm:text-5xl">{next ? prayerLabel(next.prayer, lang) : "—"}</p>
            {next && (
              <p className="mt-2 text-lg opacity-95">
                {clock(next.time, timeZone, lang)}{next.date !== today && <span className="ms-2 text-sm opacity-80">({t("tomorrow")})</span>}
              </p>
            )}
            {next && (
              <p className="mt-4 font-mono text-3xl font-semibold tracking-wide sm:text-4xl">
                {countdown(next.time - now, lang)} <span className="ms-2 text-base font-normal opacity-80">{t("remaining")}</span>
              </p>
            )}
          </div>
          <div className="space-y-2 text-sm sm:text-end">
            <p className="flex items-center gap-2 sm:justify-end"><FaMapMarkerAlt className="text-emerald-100" />{placeName}</p>
            <p>{longDate(today, lang)}</p>
            <p className="flex items-center gap-2 sm:justify-end"><FaMoon className="text-emerald-100" />{hijriLabel(today, settings.hijri_offset_days, lang)}</p>
            {current && <p>{t("currentWaqt")}: <strong>{prayerLabel(current, lang)}</strong></p>}
          </div>
        </div>
      </section>

      <section>
        <SectionTitle>{t("today")}</SectionTitle>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {ALL_TIMES.map((k) => {
            const isCurrent = current === k;
            const isNext = next?.prayer === k && next.date === today;
            const muted = k === "sunrise" || k === "sunset";
            return (
              <li key={k}
                className={`rounded-2xl border p-4 text-center transition ${isCurrent ? "border-primary bg-emerald-50/90 text-primary ring-2 ring-primary/30 dark:bg-emerald-950/40" : isNext ? "border-emerald-300 bg-emerald-50/40 dark:bg-emerald-900/20" : "border-gray-200 bg-white dark:border-slate-700 dark:bg-slate-800"}`}>
                <p className={`text-sm ${muted ? "text-gray-500 dark:text-slate-400" : ""}`}>{prayerLabel(k, lang)}</p>
                <p className={`mt-1 text-lg font-bold ${muted ? "text-gray-500 dark:text-slate-400" : ""}`}>{clock(times[k], timeZone, lang)}</p>
                {isCurrent && <span className="mt-1 inline-block rounded-full bg-primary px-2 text-xs text-white font-medium">{t("currentWaqt")}</span>}
                {isNext && !isCurrent && <span className="mt-1 inline-block rounded-full bg-primary px-2 text-xs text-white">{t("nextPrayer")}</span>}
              </li>
            );
          })}
        </ul>
      </section>

      <JamaatToday times={times} today={today} now={now} jamaat={jamaat} />
      <AttendanceToday times={times} today={today} now={now} />

      <Card className="grid gap-3 text-sm sm:grid-cols-2">
        <p><span className="text-gray-500 dark:text-slate-400">{t("method")}: </span><strong>{methodName}</strong></p>
        <p><span className="text-gray-500 dark:text-slate-400">{t("angles")}: </span>{fajrA} / {ishaA}</p>
        <p><span className="text-gray-500 dark:text-slate-400">{t("asrMethod")}: </span>{settings.madhab === "shafi" ? t("shafi") : t("hanafi")}</p>
        <p><span className="text-gray-500 dark:text-slate-400">{t("timezone")}: </span>{timeZone}</p>
        <p className="sm:col-span-2 text-xs text-gray-500 dark:text-slate-400"><span>{t("source")}: </span>{t("sourceText")}</p>
      </Card>

      {announcements.length > 0 && (
        <section>
          <SectionTitle>{t("announcementsTitle")}</SectionTitle>
          <div className="space-y-3">
            {announcements.map((a) => (
              <Card key={a.id}>
                <h3 className="font-semibold">{lang === "en" && a.title_en ? a.title_en : a.title_bn}</h3>
                <p className="mt-1 whitespace-pre-line text-sm text-gray-600 dark:text-slate-300">{lang === "en" && a.body_en ? a.body_en : a.body_bn}</p>
              </Card>
            ))}
          </div>
        </section>
      )}
    </>
  );
};

export default Today;
