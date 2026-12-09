// HAFIZUL WAQT — account (profile, ID, language, theme) and the shape of the user's day.
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaCog, FaSave } from "react-icons/fa";
import { Link } from "react-router-dom";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Button, Card, Field, PageHeader, Toggle, inputCls, usePageTitle } from "../components/kit";
import AiCallSettings from "../../aicall/AiCallSettings";

const TIMEZONES = (() => {
  try { return Intl.supportedValuesOf("timeZone"); } catch { return ["Asia/Dhaka", "Asia/Kolkata", "Asia/Karachi", "Asia/Riyadh", "Asia/Dubai", "Europe/London", "America/New_York", "UTC"]; }
})();

export function DayPrefs() {
  const { prefs, savePrefs } = useWaqt();
  const { L } = useL();
  const [f, setF] = useState(prefs);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(prefs), [prefs]);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await savePrefs({ timezone: f.timezone, wake_time: f.wake_time, sleep_time: f.sleep_time, daily_summary: f.daily_summary, summary_time: f.summary_time }); toast.success(L("সংরক্ষিত", "Saved")); }
    catch (er) { toast.error(er?.message || String(er)); } finally { setBusy(false); }
  };
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Card>
      <form onSubmit={save} className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{L("আমার দিন", "My day")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={L("সময় অঞ্চল", "Time zone")}>
            <select className={inputCls} value={f.timezone} onChange={(e) => set({ timezone: e.target.value })}>
              {TIMEZONES.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          </Field>
          <Field label={L("ঘুম থেকে ওঠা", "Wake up")}><input type="time" className={inputCls} value={(f.wake_time || "").slice(0, 5)} onChange={(e) => set({ wake_time: e.target.value })} /></Field>
          <Field label={L("ঘুমাতে যাওয়া", "Bedtime")}><input type="time" className={inputCls} value={(f.sleep_time || "").slice(0, 5)} onChange={(e) => set({ sleep_time: e.target.value })} /></Field>
        </div>
        {deviceTz && deviceTz !== f.timezone && <p className="text-xs text-amber-700">{L(`এই ডিভাইসের সময় অঞ্চল ${deviceTz}।`, `This device is in ${deviceTz}.`)} <button type="button" className="underline" onClick={() => set({ timezone: deviceTz })}>{L("এটি ব্যবহার করুন", "Use it")}</button></p>}
        <p className="text-xs text-gray-500 dark:text-slate-400">{L("ঘুম থেকে ওঠা ও ঘুমের সময়ের মধ্যে খালি সময় টাইমলাইনে দেখানো হয়। নতুন কাজ এই সময় অঞ্চলে তৈরি হয়।", "Free time between wake-up and bedtime is shown on the timeline. New activities use this time zone.")}</p>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Toggle label={L("রাতে দিনের সারাংশ পাঠান", "Send a daily summary")} description={L("কতগুলো সম্পন্ন, বাকি ও মিস — আপনার উত্তর অনুযায়ী।", "Completed, pending and missed — from your answers.")} checked={Boolean(f.daily_summary)} onChange={(v) => set({ daily_summary: v })} />
          <Field label={L("সারাংশের সময়", "Summary time")}><input type="time" className={inputCls} disabled={!f.daily_summary} value={(f.summary_time || "").slice(0, 5)} onChange={(e) => set({ summary_time: e.target.value })} /></Field>
        </div>
        <Button type="submit" disabled={busy}><FaSave />{L("সংরক্ষণ করুন", "Save")}</Button>
      </form>
    </Card>
  );
}

export default function Settings() {
  const { L } = useL();
  usePageTitle(L("রুটিনের সেটিংস", "Routine settings"));
  return (
    <div className="space-y-5">
      <PageHeader icon={<FaCog />} title={L("রুটিনের সেটিংস", "Routine settings")} />
      <DayPrefs />
      <AiCallSettings />
      <p className="text-sm text-gray-600 dark:text-slate-300">{L("নাম, ভাষা ও পাসওয়ার্ড বদলাতে ", "To change your name, language or password, open ")}<Link to="/namaz/profile" className="font-medium text-primary hover:underline">{L("প্রোফাইল", "Profile")}</Link>{L(" খুলুন।", ".")}</p>
    </div>
  );
}
