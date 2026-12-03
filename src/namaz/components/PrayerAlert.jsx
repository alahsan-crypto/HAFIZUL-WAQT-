import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useNamaz } from "../context/NamazContext";
import { Button, useNow } from "./ui";
import { PRAYERS, computeDay, zonedDateString } from "../lib/prayer";
import { clock, prayerLabel } from "../lib/format";
import { MAX_WAQT_WINDOW_MINUTES, jamaatTimesForDay } from "../lib/jamaat";
import { sendJamaatAnswer, useJamaat } from "../hooks/useJamaat";
import { adhanEnabled, adhanPlaying, adhanSoundOn, adhanUrl, playAdhan, stopAdhan } from "../lib/adhan";
import { currentSubscription } from "../lib/push";
import { localNumber } from "../i18n";

const SEEN_KEY = "namaz-alert-seen-v1";
const readSeen = () => { try { return JSON.parse(sessionStorage.getItem(SEEN_KEY)) || {}; } catch { return {}; } };
const markSeen = (key) => { try { sessionStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [key]: 1 })); } catch { /* ignore */ } };
const ANSWERED = ["preparing", "going", "prayed", "later"];

/**
 * In-app prayer pop-up. When the waqt begins it shows a kind message and plays
 * the adhan; then, until the jamaat starts, it comes back every few minutes
 * ("Getting ready" / "Prayed" / "Later"). Opening a notification link
 * (/namaz?adhan=dhuhr) shows it straight away.
 */
const PrayerAlert = () => {
  const { lang, user, supabase, prayerOpts, timeZone, platform } = useNamaz();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const now = useNow(15000);
  const today = zonedDateString(now, timeZone);
  const times = useMemo(() => computeDay({ ...prayerOpts, date: today }), [prayerOpts, today]);
  const { jp, mosque, answers, setAnswer } = useJamaat(today);
  const [params, setParams] = useSearchParams();
  const forced = params.get("adhan");
  const [, force] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const autoPlayed = useRef({});

  const jt = useMemo(() => {
    if (!jp?.enabled) return {};
    const [y, m, d] = today.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return jamaatTimesForDay({ times, date: today, timeZone, weekday, custom: jp.custom_times || {}, mosque });
  }, [jp, mosque, times, today, timeZone]);

  // Which alert (if any) is due right now.
  const alert = useMemo(() => {
    if (forced && PRAYERS.includes(forced)) {
      return { key: `forced:${today}:${forced}`, prayer: forced, jamaatAt: jt[forced] || null, adhan: true, forced: true };
    }
    if (!user || !jp?.enabled) return null;
    const seen = readSeen();
    const repeat = Number(jp.repeat_minutes) || 5;
    for (const p of PRAYERS) {
      const waqt = times[p];
      if (!waqt || answers[p] && ANSWERED.includes(answers[p])) continue;
      const at = jt[p];
      const sinceWaqt = (now - waqt) / 60000;
      if (at && now < at && now >= waqt) {
        const start = Math.max(waqt.getTime(), at.getTime() - (Number(jp.max_window_minutes) || MAX_WAQT_WINDOW_MINUTES) * 60000);
        if (now < start) continue;
        const slot = Math.floor((now - start) / (repeat * 60000));
        const key = `${today}:${p}:${slot}`;
        // Every slot (every `repeat` minutes from the waqt until the jamaat) brings the pop-up, a notification and the adhan.
        if (!seen[key]) return { key, prayer: p, jamaatAt: at, adhan: slot === 0 && sinceWaqt < 5, sound: true };
      } else if (!at && sinceWaqt >= 0 && sinceWaqt < 10) {
        const key = `${today}:${p}:adhan`;
        if (!seen[key]) return { key, prayer: p, jamaatAt: null, adhan: true, sound: true };
      }
    }
    return null;
  }, [forced, user, jp, times, jt, answers, now, today]);

  function title(a) {
    return a.adhan ? L(`🕌 ${prayerLabel(a.prayer, lang)}-এর আজান হয়েছে`, `🕌 It's time for ${prayerLabel(a.prayer, lang)}`)
      : L(`🕌 ${prayerLabel(a.prayer, lang)}-এর জামাতের প্রস্তুতি নিন`, `🕌 Get ready for ${prayerLabel(a.prayer, lang)} jamaat`);
  }
  function body(a) {
    const left = a.jamaatAt ? Math.max(0, Math.ceil((a.jamaatAt - Date.now()) / 60000)) : null;
    return a.jamaatAt
      ? L(`জামাত ${clock(a.jamaatAt, timeZone, lang)}-এ, আর ${localNumber(left, lang)} মিনিট বাকি। অজু করে প্রস্তুত হয়ে নিন।`, `Jamaat at ${clock(a.jamaatAt, timeZone, lang)}, ${left} minutes left. Make wudu and get ready.`)
      : L("নামাজের দিকে আসুন, কল্যাণের দিকে আসুন।", "Come to prayer, come to success.");
  }

  // Adhan sound (once per alert) and a system notification when the tab is in the background.
  useEffect(() => {
    if (!alert || autoPlayed.current[alert.key]) return;
    autoPlayed.current[alert.key] = true;
    if ((alert.sound || alert.adhan) && adhanEnabled(platform) && adhanSoundOn()) {
      playAdhan(adhanUrl(platform)).then(setPlaying);
    }
    if (!alert.forced && "Notification" in window && Notification.permission === "granted") {
      currentSubscription().then(async (sub) => {
        if (sub && document.hidden) return; // server push already covers a device in the background
        const reg = await navigator.serviceWorker?.getRegistration("/namaz");
        // Same tag as the server push, so a repeat replaces the last one instead of piling up.
        reg?.showNotification(title(alert), {
          body: body(alert), icon: "/namaz-icon-192.png", badge: "/namaz-icon-192.png",
          tag: `jamaat:${today}:${alert.prayer}`, renotify: true, requireInteraction: true, vibrate: [300, 150, 300, 150, 600],
          data: { url: `/namaz?adhan=${alert.prayer}` },
        });
      }).catch(() => {});
    }
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alert?.key]);

  if (!alert) return null;
  const minutesLeft = alert.jamaatAt ? Math.max(0, Math.ceil((alert.jamaatAt - now) / 60000)) : null;
  const close = () => {
    stopAdhan(); setPlaying(false); markSeen(alert.key);
    if (alert.forced) { params.delete("adhan"); setParams(params, { replace: true }); }
    force((n) => n + 1);
  };
  const answer = async (response) => {
    if (!user) return close();
    setBusy(true);
    try {
      await sendJamaatAnswer(supabase, { date: today, prayer: alert.prayer, response });
      setAnswer(alert.prayer, response);
      toast.success(response === "preparing" ? L("মাশাআল্লাহ! জামাত শুরুর সময় একবার জানানো হবে", "MashaAllah! We'll call once when the jamaat starts")
        : response === "prayed" ? L("আলহামদুলিল্লাহ! ট্র্যাকারে লেখা হয়েছে", "Alhamdulillah! Saved to your tracker")
        : L("ঠিক আছে, পরে পড়ে নিতে ভুলবেন না", "OK, don't forget to pray"));
      close();
    } catch (e) {
      toast.error(e?.message || L("সমস্যা হয়েছে", "Something went wrong"));
    }
    setBusy(false);
  };
  const toggleAdhan = async () => {
    if (adhanPlaying()) { stopAdhan(); setPlaying(false); } else setPlaying(await playAdhan(adhanUrl(platform)));
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="namaz-alert-title">
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white text-gray-800 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
        <div className="bg-gradient-to-br from-[#4A90E2] to-[#3A75C4] p-6 text-center text-white">
          <p className="text-5xl" aria-hidden>🕌</p>
          <h2 id="namaz-alert-title" className="mt-2 text-2xl font-bold">{title(alert).replace("🕌 ", "")}</h2>
          <p className="mt-1 text-sm opacity-90">{L("হাইয়া আলাস সালাহ · হাইয়া আলাল ফালাহ", "Hayya ʿalas-salah · Hayya ʿalal-falah")}</p>
          {minutesLeft !== null && (
            <p className="mt-4 font-mono text-4xl font-semibold">{localNumber(minutesLeft, lang)} <span className="text-base font-normal">{L("মিনিট পর জামাত", "min to jamaat")}</span></p>
          )}
        </div>
        <div className="space-y-4 p-5">
          <p className="text-center text-gray-700 dark:text-slate-200">{body(alert)}{mosque && alert.jamaatAt ? ` (${mosque.name})` : ""}</p>
          {adhanEnabled(platform) && (
            <Button variant="outline" className="w-full" onClick={toggleAdhan}>{playing ? `⏹ ${L("আজান থামান", "Stop adhan")}` : `▶ ${L("আজান শুনুন", "Play adhan")}`}</Button>
          )}
          {user ? (
            <div className="grid gap-2">
              {alert.jamaatAt && <Button className="!min-h-[48px] !text-base" disabled={busy} onClick={() => answer("preparing")}>🧎 {L("প্রস্তুত হচ্ছি", "Getting ready")}</Button>}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="gold" disabled={busy} onClick={() => answer("prayed")}>🤲 {L("পড়ে ফেলেছি", "Already prayed")}</Button>
                <Button variant="outline" disabled={busy} onClick={() => answer("later")}>⏰ {L("পরে পড়ব", "Later")}</Button>
              </div>
            </div>
          ) : null}
          <button type="button" className="block w-full text-center text-sm text-gray-500 hover:underline dark:text-slate-400" onClick={close}>{L("এখন বন্ধ করুন", "Close for now")}</button>
        </div>
      </div>
    </div>
  );
};
export default PrayerAlert;
