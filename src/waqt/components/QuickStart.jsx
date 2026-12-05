// First visit: start from a ready-made day (all editable) or an empty schedule.
import { useState } from "react";
import toast from "react-hot-toast";
import { FaBriefcase, FaGraduationCap, FaPlus, FaSun } from "react-icons/fa";
import { Link } from "react-router-dom";
import { newActivity, normalizeQuestions, QUESTION_PRESETS } from "../lib/activities";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Button, Card } from "./kit";

const DAY = {
  student: [
    ["06:00", 15, "wake", "ঘুম থেকে ওঠা", "Wake up"],
    ["07:00", 60, "study", "পদার্থবিজ্ঞান পড়া", "Study Physics"],
    ["09:00", 240, "work", "ক্লাস / কাজ", "Classes / work"],
    ["13:00", 45, "meal", "দুপুরের খাবার", "Lunch"],
    ["15:00", 90, "study", "গণিত পড়া", "Study Mathematics"],
    ["17:00", 45, "exercise", "ব্যায়াম", "Exercise"],
    ["20:00", 90, "study", "পড়া ও রিভিশন", "Study and revision"],
    ["22:00", 20, "review", "দিনের অগ্রগতি পর্যালোচনা", "Review daily progress"],
    ["23:00", 15, "sleep", "ঘুম", "Sleep"],
  ],
  worker: [
    ["05:45", 15, "wake", "ঘুম থেকে ওঠা", "Wake up"],
    ["06:30", 30, "exercise", "সকালের হাঁটা", "Morning walk"],
    ["09:00", 180, "work", "গভীর মনোযোগের কাজ", "Deep work"],
    ["13:00", 45, "meal", "দুপুরের খাবার", "Lunch"],
    ["14:00", 180, "work", "মিটিং ও ইমেইল", "Meetings and email"],
    ["19:30", 45, "reading", "বই পড়া", "Reading"],
    ["22:00", 20, "review", "দিনের পর্যালোচনা", "Daily review"],
    ["23:00", 15, "sleep", "ঘুম", "Sleep"],
  ],
};

export default function QuickStart() {
  const { prefs, saveActivities, savePrefs, today } = useWaqt();
  const { L, lang } = useL();
  const [busy, setBusy] = useState("");

  const applyTemplate = async (key) => {
    setBusy(key);
    try {
      await saveActivities(DAY[key].map(([time, duration, category, bn, en]) => {
        const base = newActivity(prefs, { date: today, time, category });
        const light = ["wake", "sleep", "meal"].includes(category);
        return {
          ...base, title: lang === "bn" ? bn : en, duration_minutes: duration, repeat_type: "daily",
          advance_minutes: light ? [10] : base.advance_minutes, repeat_every_minutes: light ? 0 : base.repeat_every_minutes,
          ask_on_end: !["wake", "sleep"].includes(category), questions: normalizeQuestions(QUESTION_PRESETS[category] || []),
        };
      }));
      await savePrefs({ onboarded: true });
      toast.success(L("আপনার দিন সাজানো হয়েছে — যেকোনো কাজ বদলাতে পারবেন", "Your day is set — change anything you like"));
    } catch (e) {
      toast.error(e?.message || String(e));
    } finally { setBusy(""); }
  };

  const options = [
    ["student", FaGraduationCap, L("শিক্ষার্থীর দিন", "Student day"), L("পড়া, ক্লাস, ব্যায়াম, রিভিশন", "Study, classes, exercise, revision")],
    ["worker", FaBriefcase, L("কর্মজীবীর দিন", "Working day"), L("গভীর কাজ, মিটিং, পড়া, পর্যালোচনা", "Deep work, meetings, reading, review")],
  ];
  return (
    <Card className="overflow-hidden !p-0">
      <div className="bg-gradient-to-r from-brand-700 to-brand-900 px-5 py-5 text-white sm:px-6">
        <p className="flex items-center gap-2 text-sm text-gold-200"><FaSun />{L("শুরু করা যাক", "Let's begin")}</p>
        <h2 className="mt-1 text-xl font-bold">{L("আপনার ২৪ ঘণ্টা সাজান", "Plan your 24 hours")}</h2>
        <p className="mt-1 text-sm text-emerald-100/85">{L("প্রস্তুত একটি দিন বেছে নিন (সব কাজ পরে বদলানো যাবে), অথবা নিজের মতো প্রথম কাজটি যোগ করুন।", "Pick a ready-made day (everything stays editable) or add your first activity yourself.")}</p>
      </div>
      <div className="grid gap-3 p-5 sm:grid-cols-3 sm:p-6">
        {options.map(([key, Icon, title, sub]) => (
          <button key={key} type="button" disabled={Boolean(busy)} onClick={() => applyTemplate(key)}
            className="flex items-start gap-3 rounded-2xl border border-gray-200 p-4 text-start transition hover:border-brand-400 hover:shadow-md disabled:opacity-60 dark:border-slate-700">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200"><Icon /></span>
            <span><span className="block font-semibold text-gray-900 dark:text-white">{busy === key ? L("সাজানো হচ্ছে…", "Setting up…") : title}</span><span className="block text-xs text-gray-500 dark:text-slate-400">{sub}</span></span>
          </button>
        ))}
        <Link to="/app/schedule?new=1" className="flex items-start gap-3 rounded-2xl border border-dashed border-gray-300 p-4 transition hover:border-brand-400 dark:border-slate-600">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold-100 text-gold-600 dark:bg-gold-500/15"><FaPlus /></span>
          <span><span className="block font-semibold text-gray-900 dark:text-white">{L("নিজে শুরু করুন", "Start from scratch")}</span><span className="block text-xs text-gray-500 dark:text-slate-400">{L("প্রথম কাজটি যোগ করুন", "Add your first activity")}</span></span>
        </Link>
      </div>
      <div className="flex justify-end px-5 pb-4 sm:px-6"><Button variant="ghost" className="text-xs" onClick={() => savePrefs({ onboarded: true })}>{L("পরে করব", "Later")}</Button></div>
    </Card>
  );
}
