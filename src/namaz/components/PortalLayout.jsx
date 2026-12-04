import { useEffect } from "react";
import { Helmet } from "react-helmet";
import { Outlet } from "react-router-dom";
import { FaMoon, FaSun } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { LANGS } from "../i18n";
import PrayerAlert from "./PrayerAlert";
import AttendancePopup from "./AttendancePopup";
import InboxBell from "./InboxBell";
import InboxLiveAlert from "./InboxLiveAlert";
import { currentSubscription, pushSupported, registerServiceWorker, subscribePush } from "../lib/push";

const PortalLayout = () => {
  const { t, lang, setLang, dir, isDark, setTheme, user, supabase, platform } = useNamaz();
  const portalName = platform.branding?.[`portal_name_${lang}`] || t("portalName");

  // Installable PWA + keep this device's push subscription fresh (browsers rotate them).
  useEffect(() => {
    if (!pushSupported()) return;
    registerServiceWorker().then(async () => {
      if (!user || !supabase || Notification.permission !== "granted") return;
      if (await currentSubscription()) await subscribePush(supabase, user.id);
    }).catch(() => {});
  }, [user, supabase]);

  return (
    <div className={`namaz-portal ${isDark ? "namaz-dark" : ""}`} dir={dir} lang={lang}>
      <Helmet>
        <title>{portalName}</title>
        <link rel="manifest" href="/namaz-manifest.webmanifest" />
        <meta name="theme-color" content="#4A90E2" />
        <link rel="apple-touch-icon" href="/namaz-icon-192.png" />
      </Helmet>
      <div className="overflow-hidden rounded-3xl border border-gray-200 bg-white text-gray-800 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        <header className="flex flex-wrap items-center justify-between gap-3 px-4 pt-5 sm:px-6">
          <div>
            <h1 className="text-2xl font-bold text-primary sm:text-3xl">{portalName}</h1>
            <p className="text-sm text-gray-600 dark:text-slate-300">{t("tagline")}</p>
          </div>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="namaz-lang">{t("language")}</label>
            <select id="namaz-lang" value={lang} onChange={(e) => setLang(e.target.value)}
              className="select select-bordered select-sm bg-white dark:border-slate-600 dark:bg-slate-800">
              {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
            <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={isDark ? t("lightMode") : t("darkMode")} title={isDark ? t("lightMode") : t("darkMode")}>
              {isDark ? <FaSun className="text-primary" /> : <FaMoon />}
            </button>
            {/* Top-right bell: messages arrive here instantly; tap opens the inbox. */}
            <InboxBell />
          </div>
        </header>
        <main className="mt-4 space-y-6 border-t border-gray-200 p-4 dark:border-slate-700 sm:p-6">
          <Outlet />
        </main>
      </div>
      <PrayerAlert />
      <AttendancePopup />
      <InboxLiveAlert />
    </div>
  );
};

export default PortalLayout;
