// HAFIZUL WAQT — public home page. Signed-in visitors go straight to their day.
import { Link, Navigate } from "react-router-dom";
import { FaBell, FaCalendarAlt, FaChartLine, FaCheckCircle, FaClipboardList, FaGlobe, FaMoon, FaMosque, FaRedo, FaStream, FaSun } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { BRAND } from "../../../shared/brand.js";
import { useL } from "../lib/useL";
import { Logo, Spinner, usePageTitle } from "../components/kit";

export default function Landing() {
  const { ready, user, lang, setLang, isDark, setTheme, dir } = useNamaz();
  const { L } = useL();
  usePageTitle("");
  if (!ready) return <div className="grid min-h-screen place-items-center"><Spinner /></div>;
  if (user) return <Navigate to="/app" replace />;

  const features = [
    [FaCalendarAlt, L("২৪ ঘণ্টার সময়সূচি", "24-hour schedule"), L("ঘুম থেকে ওঠা থেকে ঘুম পর্যন্ত সীমাহীন কাজ — প্রতিদিন, সাপ্তাহিক বা নিজের মতো পুনরাবৃত্তি।", "Unlimited activities from waking to sleeping — daily, weekly or custom repetition.")],
    [FaBell, L("বুদ্ধিমান রিমাইন্ডার ইঞ্জিন", "Intelligent reminder engine"), L("৩০, ১৫, ১০, ৫ মিনিট আগে — আর শুরু পর্যন্ত বারবার। অ্যাপ বন্ধ থাকলেও আসল ডিভাইস নোটিফিকেশন।", "30, 15, 10, 5 minutes before — and repeatedly until start. Real device notifications even when the app is closed.")],
    [FaCheckCircle, L("স্বয়ংক্রিয় হাজিরা", "Automatic check-ins"), L("শুরুতে জিজ্ঞেস: শুরু করেছেন? এক চাপে উত্তর — শুরু করেছি, করিনি, পরে মনে করান।", "At the start: have you begun? One-tap answers — started, not started, remind me later.")],
    [FaClipboardList, L("কাজ শেষে প্রশ্ন", "Follow-up questions"), L("কোন অধ্যায়, কত পৃষ্ঠা, কতটা বুঝেছেন, কত মিনিট — প্রতিটি কাজের ধরন অনুযায়ী নিজের প্রশ্ন।", "Which chapter, how many pages, how well understood, how many minutes — your own questions per activity type.")],
    [FaStream, L("পরিকল্পনা বনাম বাস্তব", "Planned vs actual"), L("দৈনিক টাইমলাইন: সম্পন্ন, দেরি, মিস, সরানো কাজ আর খালি সময় — শুধু আপনার নিজের উত্তর অনুযায়ী।", "A daily timeline of completed, delayed, missed and moved activities and free time — only from your own answers.")],
    [FaChartLine, L("সাপ্তাহিক ও মাসিক বিশ্লেষণ", "Weekly & monthly analytics"), L("সম্পন্নের হার, প্রকৃত কাজের ঘণ্টা, ধারাবাহিকতা, কোন সময়ে আপনি সবচেয়ে ভালো করেন।", "Completion rate, actual hours, streaks, and when you follow through best.")],
  ];
  const sample = [
    ["6:30", L("পদার্থবিজ্ঞান পড়ার সময় ঘনিয়ে আসছে।", "Your Physics study time is approaching.")],
    ["6:45", L("পদার্থবিজ্ঞান পড়ার প্রস্তুতি নিন।", "Get ready for your Physics study session.")],
    ["6:50", L("শীঘ্রই পদার্থবিজ্ঞান পড়া শুরু।", "Your Physics study time starts soon.")],
    ["6:55", L("আর ৫ মিনিট পর পদার্থবিজ্ঞান পড়া।", "Physics starts in 5 minutes.")],
    ["7:00", L("এখন পদার্থবিজ্ঞান পড়ার সময়। শুরু করেছেন?", "It's time to study Physics. Have you started?")],
    ["8:00", L("পড়া শেষ? কোন অধ্যায়, কত পৃষ্ঠা পড়লেন?", "Done? Which chapter, how many pages?")],
  ];

  return (
    <div className={`namaz-portal min-h-screen bg-white text-gray-800 dark:bg-slate-950 dark:text-slate-100 ${isDark ? "namaz-dark" : ""}`} dir={dir} lang={lang}>
      <header className="sticky top-0 z-30 border-b border-gray-100 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Link to="/"><Logo size={38} /></Link>
          <nav className="ms-auto flex items-center gap-1">
            <Link to="/namaz" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800 sm:inline-flex sm:items-center sm:gap-2"><FaMosque />{L("নামাজের সময়", "Prayer times")}</Link>
            <button type="button" onClick={() => setLang(lang === "bn" ? "en" : "bn")} className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"><FaGlobe />{lang === "bn" ? "EN" : "বাং"}</button>
            <button type="button" onClick={() => setTheme(isDark ? "light" : "dark")} className="grid h-9 w-9 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Theme">{isDark ? <FaSun className="text-gold-400" /> : <FaMoon />}</button>
            <Link to="/login" className="rounded-lg px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-200 dark:hover:bg-slate-800">{L("লগইন", "Sign in")}</Link>
          </nav>
        </div>
      </header>

      <section className="relative overflow-hidden bg-gradient-to-br from-brand-700 via-brand-900 to-brand-950 text-white">
        <div className="pointer-events-none absolute -end-32 -top-32 h-[28rem] w-[28rem] rounded-full border-[60px] border-gold-400/10" />
        <div className="pointer-events-none absolute -bottom-40 -start-20 h-96 w-96 rounded-full bg-brand-400/10 blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:py-24 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className="font-arabic inline-block text-3xl text-gold-300 sm:text-4xl" dir="rtl" lang="ar">{BRAND.arabic}</p>
            <h1 className="mt-2 text-4xl font-extrabold tracking-[0.06em] sm:text-6xl">{BRAND.name}</h1>
            <p className="mt-5 max-w-xl text-lg text-emerald-50/90">{lang === "bn" ? BRAND.tagline_bn : BRAND.tagline_en}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/register" className="btn h-12 min-h-0 rounded-xl border-0 bg-gold-400 px-6 text-base text-brand-950 hover:bg-gold-300">{L("বিনামূল্যে শুরু করুন", "Get started free")}</Link>
              <Link to="/login" className="btn btn-outline h-12 min-h-0 rounded-xl border-white/40 px-6 text-base text-white hover:border-white hover:bg-white/10">{L("লগইন", "Sign in")}</Link>
            </div>
            <p className="mt-4 text-sm text-emerald-100/70">{L("Google বা GitHub দিয়ে এক চাপে লগইন", "One-tap sign-in with Google or GitHub")}</p>
          </div>
          <div className="rounded-3xl bg-white/10 p-5 shadow-2xl ring-1 ring-white/15 backdrop-blur">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-gold-200"><FaBell />{L("উদাহরণ: সকাল ৭টায় পদার্থবিজ্ঞান", "Example: Physics at 7:00 AM")}</p>
            <ol className="space-y-2.5">
              {sample.map(([t, msg], i) => (
                <li key={t} className="flex items-start gap-3 rounded-2xl bg-white/95 p-3 text-gray-800 shadow-sm" style={{ opacity: 0.55 + (i / sample.length) * 0.45 }}>
                  <img src={BRAND.logo} alt="" className="h-8 w-8 rounded-lg" />
                  <div className="min-w-0"><p className="text-[11px] font-semibold text-brand-700">{BRAND.name} · {t}</p><p className="text-sm">{msg}</p></div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-center text-3xl font-bold text-gray-900 dark:text-white">{L("আপনার পুরো দিন, এক জায়গায়", "Your whole day, in one place")}</h2>
        <p className="mx-auto mt-2 max-w-2xl text-center text-gray-600 dark:text-slate-300">{L("শুধু রিমাইন্ডার নয় — কাজ শুরু হলো কি না, কতটা হলো আর সময় কোথায় গেল, সব আপনার সাথে মিলিয়ে রাখে।", "Not just reminders — it keeps track with you of whether you started, how much you did and where the time went.")}</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([Icon, title, text]) => (
            <div key={title} className="rounded-3xl border border-gray-100 bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg dark:border-slate-800 dark:bg-slate-900">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-xl text-brand-700 dark:bg-brand-900/40 dark:text-brand-200"><Icon /></span>
              <h3 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
              <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-slate-50 py-16 dark:bg-slate-900/50">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 md:grid-cols-3">
          {[[FaCalendarAlt, "১", "1", L("পরিকল্পনা করুন", "Plan"), L("প্রতিটি কাজের সময়, পুনরাবৃত্তি, রিমাইন্ডার ও শেষের প্রশ্ন ঠিক করুন।", "Set each activity's time, repetition, reminders and end questions.")],
            [FaRedo, "২", "2", L("মনে করিয়ে দেওয়া হবে", "Get reminded"), L("সার্ভার থেকে নির্ধারিত সময়ে ডিভাইসে নোটিফিকেশন — বারবার, আপনার সীমা পর্যন্ত।", "Scheduled server-side, delivered to your device — repeatedly, up to your limit.")],
            [FaCheckCircle, "৩", "3", L("হাজিরা ও রিপোর্ট", "Check in & report"), L("শুরু ও শেষে এক চাপে উত্তর দিন; ইতিহাস ও অগ্রগতি স্বয়ংক্রিয়ভাবে তৈরি হয়।", "Answer with one tap at start and end; history and progress build themselves.")]].map(([Icon, bn, en, title, text]) => (
            <div key={title} className="relative rounded-3xl bg-white p-6 shadow-sm dark:bg-slate-900">
              <span className="absolute end-5 top-4 text-5xl font-black text-brand-50 dark:text-slate-800">{lang === "bn" ? bn : en}</span>
              <Icon className="text-2xl text-gold-500" />
              <h3 className="mt-3 text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
              <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16">
        <div className="flex flex-col items-start gap-6 rounded-3xl bg-gradient-to-r from-brand-800 to-brand-950 p-8 text-white md:flex-row md:items-center">
          <FaMosque className="text-5xl text-gold-300" />
          <div className="flex-1">
            <h2 className="text-2xl font-bold">{L("নামাজ মডিউল — আলাদা, পূর্ণাঙ্গ", "The prayer module — separate and complete")}</h2>
            <p className="mt-1 text-emerald-50/85">{L("ফজর, যোহর, আসর, মাগরিব, এশা — সঠিক হিসাব, মসজিদের জামাতের সময়, নামাজের রিমাইন্ডার ও হাজিরা। আপনার ব্যক্তিগত সময়সূচির সাথে মিলেমিশে, কিন্তু আলাদা।", "Fajr, Dhuhr, Asr, Maghrib, Isha — accurate times, mosque jamaat schedules, prayer reminders and attendance. Alongside your personal schedule, never in its way.")}</p>
          </div>
          <Link to="/namaz" className="btn h-11 min-h-0 rounded-xl border-0 bg-gold-400 px-5 text-brand-950 hover:bg-gold-300">{L("আজকের নামাজের সময়", "Today's prayer times")}</Link>
        </div>
      </section>

      <footer className="border-t border-gray-100 py-8 dark:border-slate-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-sm text-gray-500">
          <Logo size={30} />
          <nav className="flex flex-wrap gap-4"><Link to="/about" className="hover:text-brand-700">{L("আমাদের সম্পর্কে", "About")}</Link><Link to="/contact" className="hover:text-brand-700">{L("যোগাযোগ", "Contact")}</Link><Link to="/namaz" className="hover:text-brand-700">{L("নামাজ", "Prayer")}</Link></nav>
          <p>© {new Date().getFullYear()} {BRAND.name}</p>
        </div>
      </footer>
    </div>
  );
}
