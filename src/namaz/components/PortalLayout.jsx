// Prayer / নামাজ module inside the HAFIZUL WAQT app frame: its own tabs, the
// same sidebar, alerts and push subscription as the rest of the app.
import { Helmet } from "react-helmet";
import { NavLink, Outlet } from "react-router-dom";
import { FaBell, FaCalendarAlt, FaChartPie, FaCheckSquare, FaClock, FaMosque, FaUsers } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";

const PortalLayout = () => {
  const { t, lang, platform } = useNamaz();
  const L = (bn, en) => (lang === "bn" ? bn : en);
  const portalName = platform.branding?.[`portal_name_${lang}`] || t("portalName");
  const tabs = [
    { to: "/namaz", end: true, icon: FaClock, label: L("আজকের ওয়াক্ত", "Today") },
    { to: "/namaz/jamaat", icon: FaUsers, label: L("জামাত", "Jamaat") },
    { to: "/namaz/calendar", icon: FaCalendarAlt, label: L("মাসিক সময়", "Monthly") },
    { to: "/namaz/tracker", icon: FaCheckSquare, label: L("হাজিরা", "Tracker") },
    { to: "/namaz/report", icon: FaChartPie, label: L("রিপোর্ট", "Report") },
    { to: "/namaz/my-mosque", icon: FaMosque, label: L("আমার মসজিদ", "My mosque") },
    { to: "/namaz/notifications", icon: FaBell, label: L("রিমাইন্ডার", "Reminders") },
  ];
  return (
    <div>
      <Helmet><title>{`${L("নামাজ", "Prayer")} · ${portalName}`}</title></Helmet>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-lg text-white shadow"><FaMosque /></span>
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">{L("নামাজ", "Prayer / নামাজ")}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400">{L("পাঁচ ওয়াক্ত, জামাত, রিমাইন্ডার ও হাজিরা", "Five prayers, jamaat, reminders and attendance")}</p>
          </div>
        </div>
      </div>
      <nav className="hw-scroll -mx-3 mb-5 flex gap-1.5 overflow-x-auto px-3 pb-1" aria-label={L("নামাজ মেনু", "Prayer menu")}>
        {tabs.map((tb) => (
          <NavLink key={tb.to} to={tb.to} end={tb.end}
            className={({ isActive }) => `flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium transition ${isActive ? "bg-brand-700 text-white shadow" : "bg-white text-gray-600 ring-1 ring-gray-200 hover:text-brand-700 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"}`}>
            <tb.icon className="text-xs" />{tb.label}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-6"><Outlet /></div>
    </div>
  );
};

export default PortalLayout;
