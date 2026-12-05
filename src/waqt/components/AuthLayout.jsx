// Sign-in pages: brand panel on the left (desktop), the form on the right.
import { Link, Outlet } from "react-router-dom";
import { FaBell, FaCheckCircle, FaChartLine, FaMosque } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { BRAND } from "../../../shared/brand.js";
import { Logo } from "./kit";
import { useL } from "../lib/useL";

export default function AuthLayout() {
  const { isDark, dir, lang } = useNamaz();
  const { L } = useL();
  const points = [
    [FaBell, L("কাজ শুরুর আগে আসল ডিভাইস নোটিফিকেশন", "Real device notifications before every activity")],
    [FaCheckCircle, L("শুরু ও শেষে হাজিরা, বিস্তারিত রিপোর্ট", "Check-ins at start and end, detailed reports")],
    [FaChartLine, L("পরিকল্পনা বনাম বাস্তব — দৈনিক, সাপ্তাহিক, মাসিক", "Planned vs actual — daily, weekly, monthly")],
    [FaMosque, L("পাঁচ ওয়াক্ত নামাজ মডিউল আলাদাভাবে", "The five-prayer module, side by side")],
  ];
  return (
    <div className={`namaz-portal ${isDark ? "namaz-dark" : ""}`} dir={dir} lang={lang}>
      <div className="grid min-h-screen bg-slate-50 dark:bg-slate-950 lg:grid-cols-2">
        <section className="relative hidden overflow-hidden bg-gradient-to-br from-brand-700 via-brand-900 to-brand-950 p-12 text-white lg:flex lg:flex-col">
          <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full border-[40px] border-gold-400/10" />
          <div className="pointer-events-none absolute -bottom-32 -left-20 h-80 w-80 rounded-full bg-brand-500/10 blur-2xl" />
          <Link to="/"><Logo light size={48} /></Link>
          <div className="my-auto max-w-md">
            <h1 className="text-3xl font-bold leading-snug">{L("প্রতিটি ঘণ্টা, আমানতের মতো রক্ষা করুন।", "Guard every hour like a trust.")}</h1>
            <p className="mt-3 text-emerald-100/80">{lang === "bn" ? BRAND.tagline_bn : BRAND.tagline_en}</p>
            <ul className="mt-8 space-y-3">
              {points.map(([Icon, text]) => (
                <li key={text} className="flex items-center gap-3 text-sm"><span className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-gold-300"><Icon /></span>{text}</li>
              ))}
            </ul>
          </div>
          <p className="font-arabic text-2xl text-gold-200" dir="rtl" lang="ar">{BRAND.arabic}</p>
        </section>
        <section className="flex flex-col items-center justify-center px-4 py-10">
          <Link to="/" className="mb-6 lg:hidden"><Logo size={44} /></Link>
          <div className="w-full max-w-md"><Outlet /></div>
        </section>
      </div>
    </div>
  );
}
