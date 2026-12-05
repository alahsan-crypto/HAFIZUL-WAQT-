/* eslint-disable react/prop-types */
// HAFIZUL WAQT app frame: sidebar on desktop, top bar + bottom tabs on phones.
// Mounted once around every signed-in page, so prayer pop-ups, the live inbox
// alert and this device's push subscription work on every screen.
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  FaBell, FaCalendarAlt, FaChartBar, FaCog, FaHistory, FaInbox, FaMoon, FaMosque, FaPlus, FaShieldAlt,
  FaSignOutAlt, FaStream, FaSun, FaThLarge, FaTimes, FaBars, FaGlobe,
} from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import InboxLiveAlert from "../../namaz/components/InboxLiveAlert";
import PrayerAlert from "../../namaz/components/PrayerAlert";
import AttendancePopup from "../../namaz/components/AttendancePopup";
import { currentSubscription, pushSupported, registerServiceWorker, subscribePush } from "../../namaz/lib/push";
import { WaqtProvider } from "../context/WaqtContext";
import { Logo } from "./kit";
import { useL } from "../lib/useL";
import { numL } from "../lib/activities";

function useNav() {
  const { L } = useL();
  const { isAdmin } = useNamaz();
  return [
    { group: L("আমার দিন", "My day"), items: [
      { to: "/app", end: true, icon: FaThLarge, label: L("ড্যাশবোর্ড", "Dashboard") },
      { to: "/app/schedule", icon: FaCalendarAlt, label: L("সময়সূচি", "Schedule") },
      { to: "/app/timeline", icon: FaStream, label: L("টাইমলাইন", "Timeline") },
      { to: "/app/analytics", icon: FaChartBar, label: L("অগ্রগতি", "Analytics") },
      { to: "/app/history", icon: FaHistory, label: L("ইতিহাস", "History") },
    ] },
    { group: L("মডিউল", "Modules"), items: [
      { to: "/namaz", icon: FaMosque, label: L("নামাজ", "Prayer / নামাজ") },
      { to: "/inbox", icon: FaInbox, label: L("ইনবক্স", "Inbox"), badge: "unread" },
    ] },
    { group: L("সেটিংস", "Settings"), items: [
      { to: "/app/notifications", icon: FaBell, label: L("নোটিফিকেশন", "Notifications") },
      { to: "/app/settings", icon: FaCog, label: L("অ্যাকাউন্ট ও পছন্দ", "Account & preferences") },
      ...(isAdmin ? [{ to: "/namaz/admin", icon: FaShieldAlt, label: L("অ্যাডমিন", "Admin") }] : []),
    ] },
  ];
}

const linkCls = ({ isActive }) =>
  `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive
    ? "bg-white/15 text-white shadow-inner"
    : "text-emerald-50/80 hover:bg-white/10 hover:text-white"}`;

function SideNav({ onNavigate }) {
  const nav = useNav();
  const { unread, user, profile, signOut } = useNamaz();
  const { L, lang } = useL();
  return (
    <div className="flex h-full flex-col">
      <Link to={user ? "/app" : "/"} onClick={onNavigate} className="px-4 pb-5 pt-5"><Logo light size={42} /></Link>
      <nav className="hw-scroll flex-1 space-y-5 overflow-y-auto px-3" aria-label={L("প্রধান মেনু", "Main menu")}>
        {nav.map((g) => (
          <div key={g.group}>
            <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-emerald-100/50">{g.group}</p>
            <div className="space-y-0.5">
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className={linkCls} onClick={onNavigate}>
                  <it.icon className="shrink-0 text-base opacity-90" />
                  <span className="flex-1 truncate">{it.label}</span>
                  {it.badge === "unread" && unread > 0 && (
                    <span className="rounded-full bg-gold-400 px-1.5 text-[11px] font-bold text-brand-950">{numL(unread > 99 ? "99+" : unread, lang)}</span>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        {user ? (
          <div className="flex items-center gap-3 rounded-xl px-2 py-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold-400 text-sm font-bold text-brand-950">
              {(profile?.full_name || user.email || "?").trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{profile?.full_name || user.email}</p>
              {profile?.member_id ? <p className="truncate font-mono text-[11px] text-emerald-100/70">ID {profile.member_id}</p> : <p className="truncate text-[11px] text-emerald-100/70">{user.email}</p>}
            </div>
            <button type="button" onClick={signOut} className="grid h-9 w-9 place-items-center rounded-lg text-emerald-50/80 hover:bg-white/10 hover:text-white" title={L("লগআউট", "Sign out")} aria-label={L("লগআউট", "Sign out")}><FaSignOutAlt /></button>
          </div>
        ) : (
          <div className="grid gap-2">
            <Link to="/login" onClick={onNavigate} className="rounded-xl bg-gold-400 px-3 py-2 text-center text-sm font-semibold text-brand-950 hover:bg-gold-300">{L("লগইন", "Sign in")}</Link>
            <Link to="/register" onClick={onNavigate} className="rounded-xl border border-white/20 px-3 py-2 text-center text-sm font-medium text-white hover:bg-white/10">{L("অ্যাকাউন্ট খুলুন", "Create account")}</Link>
          </div>
        )}
      </div>
    </div>
  );
}

function TopTools() {
  const { lang, setLang, isDark, setTheme } = useNamaz();
  const { L } = useL();
  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={() => setLang(lang === "bn" ? "en" : "bn")} className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800" title={L("ভাষা", "Language")}>
        <FaGlobe /> {lang === "bn" ? "EN" : "বাং"}
      </button>
      <button type="button" onClick={() => setTheme(isDark ? "light" : "dark")} className="grid h-9 w-9 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label={isDark ? L("লাইট মোড", "Light mode") : L("ডার্ক মোড", "Dark mode")}>
        {isDark ? <FaSun className="text-gold-400" /> : <FaMoon />}
      </button>
    </div>
  );
}

function BottomTabs() {
  const { L, lang } = useL();
  const { unread } = useNamaz();
  const tab = ({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? "text-brand-700 dark:text-gold-300" : "text-gray-500 dark:text-slate-400"}`;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 lg:hidden" aria-label={L("দ্রুত মেনু", "Quick menu")}>
      <div className="mx-auto flex max-w-lg items-end">
        <NavLink to="/app" end className={tab}><FaThLarge className="text-lg" />{L("আজ", "Today")}</NavLink>
        <NavLink to="/app/schedule" className={tab}><FaCalendarAlt className="text-lg" />{L("সময়সূচি", "Schedule")}</NavLink>
        <Link to="/app/schedule?new=1" className="-mt-5 flex flex-1 flex-col items-center" aria-label={L("নতুন কাজ", "New activity")}>
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-lg ring-4 ring-white dark:ring-slate-900"><FaPlus /></span>
        </Link>
        <NavLink to="/namaz" className={tab}><FaMosque className="text-lg" />{L("নামাজ", "Prayer")}</NavLink>
        <NavLink to="/inbox" className={tab}>
          <span className="relative"><FaInbox className="text-lg" />{unread > 0 && <span className="absolute -right-2 -top-1.5 rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">{numL(unread > 9 ? "9+" : unread, lang)}</span>}</span>
          {L("ইনবক্স", "Inbox")}
        </NavLink>
      </div>
    </nav>
  );
}

export default function AppShell() {
  const { pathname } = useLocation();
  const { user, supabase, isDark, dir, lang, unread } = useNamaz();
  const [open, setOpen] = useState(false);

  // Installable app + keep this device's push subscription fresh (browsers rotate them),
  // so reminders arrive even when the app is closed.
  useEffect(() => {
    if (!pushSupported()) return;
    registerServiceWorker().then(async () => {
      if (!user || !supabase || Notification.permission !== "granted") return;
      if (await currentSubscription()) await subscribePush(supabase, user.id);
      else await subscribePush(supabase, user.id).catch(() => {}); // moves devices from the older /namaz worker
    }).catch(() => {});
  }, [user, supabase]);

  useEffect(() => { window.scrollTo(0, 0); setOpen(false); }, [pathname]);

  return (
    <WaqtProvider>
      <div className={`namaz-portal min-h-screen bg-slate-50 text-gray-800 dark:bg-slate-950 dark:text-slate-100 ${isDark ? "namaz-dark" : ""}`} dir={dir} lang={lang}>
        <div className="min-h-screen">
          {/* Desktop sidebar */}
          <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 bg-gradient-to-b from-brand-800 via-brand-900 to-brand-950 lg:block">
            <SideNav />
          </aside>
          {/* Phone drawer */}
          {open && (
            <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
              <button type="button" className="absolute inset-0 bg-black/50" aria-label="Close menu" onClick={() => setOpen(false)} />
              <aside className="absolute inset-y-0 start-0 w-72 max-w-[85vw] bg-gradient-to-b from-brand-800 via-brand-900 to-brand-950 shadow-2xl">
                <button type="button" onClick={() => setOpen(false)} className="absolute end-3 top-4 grid h-9 w-9 place-items-center rounded-lg text-white/80 hover:bg-white/10" aria-label="Close menu"><FaTimes /></button>
                <SideNav onNavigate={() => setOpen(false)} />
              </aside>
            </div>
          )}
          <div className="lg:ps-64">
            <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-gray-200/80 bg-white/90 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 sm:px-5">
              <button type="button" onClick={() => setOpen(true)} className="grid h-9 w-9 place-items-center rounded-lg text-gray-700 hover:bg-gray-100 dark:text-slate-200 dark:hover:bg-slate-800 lg:hidden" aria-label="Menu"><FaBars /></button>
              <Link to={user ? "/app" : "/"} className="lg:hidden"><Logo size={30} withText={false} /></Link>
              <span className="text-sm font-bold tracking-[0.12em] text-brand-800 dark:text-white lg:hidden">HAFIZUL WAQT</span>
              <div className="ms-auto flex items-center gap-1">
                <TopTools />
                {user && (
                  <Link to="/inbox" className="relative grid h-9 w-9 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Inbox">
                    <FaBell />
                    {unread > 0 && <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white dark:ring-slate-900" />}
                  </Link>
                )}
              </div>
            </header>
            <main className="mx-auto w-full max-w-6xl px-3 pb-28 pt-5 sm:px-5 lg:pb-10">
              <Outlet />
            </main>
          </div>
          <BottomTabs />
        </div>
        <InboxLiveAlert />
        <PrayerAlert />
        <AttendancePopup />
      </div>
    </WaqtProvider>
  );
}
