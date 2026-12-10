/* eslint-disable react/prop-types */
// Routine settings: HAFIZUL WAQT voice call — automatic prayer call switch, — link the Android app for native incoming calls,
// see linked phones and recent calls with their summaries.
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaMobileAlt, FaPhone, FaTrash } from "react-icons/fa";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { Button, Card } from "../waqt/components/kit";
import { hwAppDevices, inAndroidApp, voiceCall } from "./api";
import CallTimesEditor, { DEFAULT_CALL_OFFSETS, cleanOffsets, describeOffsets } from "./CallTimesEditor";
import { ensureNativeLinked, isNativeApp } from "../native/nativeApp";

const STATUS = {
  scheduled: ["নির্ধারিত", "Scheduled"], ringing: ["বাজছে", "Ringing"], answered: ["কথা চলছে", "In call"], completed: ["সম্পন্ন", "Completed"],
  declined: ["কেটে দেওয়া", "Declined"], missed: ["মিসড", "Missed"], cancelled: ["বাতিল", "Cancelled"], failed: ["ব্যর্থ", "Failed"], expired: ["সময় পেরিয়েছে", "Expired"],
};

export default function AiCallSettings() {
  const ctx = useNamazOptional();
  const supabase = ctx?.supabase;
  const en = ctx?.lang === "en";
  const L = (bn, e) => (en ? e : bn);
  const [devices, setDevices] = useState([]);
  const [calls, setCalls] = useState([]);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [prayerCall, setPrayerCall] = useState(true);
  const [taskCalls, setTaskCalls] = useState(true);
  const [dailyCallLimit, setDailyCallLimit] = useState(20);
  const [offsets, setOffsets] = useState(DEFAULT_CALL_OFFSETS);
  const [prayerMinutes, setPrayerMinutes] = useState(15);
  const app = inAndroidApp();

  const load = useCallback(async () => {
    if (!supabase) return;
    const [{ data: d }, { data: c }, { data: pr }, { data: wp }] = await Promise.all([
      hwAppDevices(supabase),
      supabase.from("hw_voice_calls").select("id,title,status,scheduled_at,summary,end_reason").order("scheduled_at", { ascending: false }).limit(10),
      ctx?.user ? supabase.from("notification_preferences").select("prayer_voice_call,prayer_call_minutes").eq("user_id", ctx.user.id).maybeSingle() : Promise.resolve({ data: null }),
      ctx?.user ? supabase.from("hw_preferences").select("voice_calls_enabled,daily_voice_call_limit,call_offsets").eq("user_id", ctx.user.id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    setPrayerCall(pr ? pr.prayer_voice_call !== false : true);
    setTaskCalls(wp ? wp.voice_calls_enabled !== false : true);
    setDailyCallLimit(wp?.daily_voice_call_limit || 20);
    setOffsets(wp?.call_offsets?.length ? cleanOffsets(wp.call_offsets) : DEFAULT_CALL_OFFSETS);
    setPrayerMinutes(pr?.prayer_call_minutes || 15);
    const hwDevices = d || [];
    setDevices(hwDevices);
    setCalls(c || []);
    if (app) localStorage.setItem("hw-native-call-linked", hwDevices.length ? "1" : "0");
  }, [supabase, app, ctx?.user]);
  useEffect(() => { load(); }, [load]);

  const link = async () => {
    setBusy(true);
    if (isNativeApp()) {
      // Inside the HAFIZUL WAQT app: no code to type, the app links itself.
      const n = await ensureNativeLinked(supabase, ctx?.user, { force: true });
      setBusy(false);
      if (n.ok) { toast.success(L("এই ফোন যুক্ত হয়েছে", "This phone is linked")); load(); } else toast.error(n.reason || "error");
      return;
    }
    const r = await voiceCall(supabase, "link_code");
    setBusy(false);
    if (!r.ok) { toast.error(r.error || "error"); return; }
    setCode(r);
    if (app) window.location.href = r.deep_link;
  };
  const togglePrayerCall = async () => {
    if (!ctx?.user) return;
    const next = !prayerCall;
    setPrayerCall(next);
    const { error } = await supabase.from("notification_preferences").upsert({ user_id: ctx.user.id, prayer_voice_call: next }, { onConflict: "user_id" });
    if (error) { setPrayerCall(!next); toast.error(error.message); return; }
    toast.success(next ? L("নামাজের কল চালু হয়েছে", "Prayer call turned on") : L("নামাজের কল বন্ধ হয়েছে", "Prayer call turned off"));
  };
  const savePrayerMinutes = async (m) => {
    if (!ctx?.user) return;
    const prev = prayerMinutes;
    setPrayerMinutes(m);
    const { error } = await supabase.from("notification_preferences").upsert({ user_id: ctx.user.id, prayer_call_minutes: m }, { onConflict: "user_id" });
    if (error) { setPrayerMinutes(prev); toast.error(error.message); } else toast.success(L("নামাজের কলের সময় সংরক্ষিত হয়েছে", "Prayer call time saved"));
  };
  // AI calls are active 24 hours (no sleep-time block); call_dnd_enabled is kept off.
  const saveCallPrefs = async (patch) => {
    if (!ctx?.user) return;
    const previous = { taskCalls, dailyCallLimit, offsets };
    const next = { ...previous, ...patch };
    setTaskCalls(next.taskCalls); setDailyCallLimit(next.dailyCallLimit); setOffsets(next.offsets);
    const { error } = await supabase.from("hw_preferences").upsert({
      user_id: ctx.user.id, voice_calls_enabled: next.taskCalls, call_dnd_enabled: false, daily_voice_call_limit: next.dailyCallLimit,
      call_offsets: cleanOffsets(next.offsets),
    }, { onConflict: "user_id" });
    if (error) {
      setTaskCalls(previous.taskCalls); setDailyCallLimit(previous.dailyCallLimit); setOffsets(previous.offsets);
      toast.error(error.message);
    } else toast.success(L("কলের সেটিংস সংরক্ষিত হয়েছে", "Call settings saved"));
  };
  const remove = async (id) => {
    const { error } = await supabase.rpc("hw_call_device_revoke", { _id: id });
    if (error) toast.error(error.message); else { toast.success(L("ফোন সরানো হয়েছে", "Phone removed")); load(); }
  };
  const fmt = (iso) => new Date(iso).toLocaleString(en ? "en-GB" : "bn-BD", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

  return (
    <Card>
      <div className="space-y-4" id="ai-call">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white"><FaPhone className="text-primary" />{L("হাফিজুল ওয়াক্তের ভয়েস কল", "HAFIZUL WAQT voice call")}</h2>
        <p className="text-sm text-gray-600 dark:text-slate-300">
          {L(`হাফিজুল ওয়াক্তের এআই ২৪ ঘণ্টা সক্রিয়। প্রতি ওয়াক্তে নামাজের ${prayerMinutes} মিনিট আগে কল আসবে। যে কাজে "ভয়েস কল" চালু করবেন, সেখানে কল আসবে: ${describeOffsets(offsets, L)}। "পরে"-র কলগুলো শুধু হাজিরা না দিলে আসে। সব সময় নিচে থেকে বদলানো যায়।`,
            `The HAFIZUL WAQT AI is active 24 hours. It calls ${prayerMinutes} minutes before each prayer. Tasks with "Voice call" on get calls: ${describeOffsets(offsets, L)}. "After" calls ring only if you have not checked in. Change any time below.`)}
        </p>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <span>
            <span className="block font-medium">{L(`নামাজের ${prayerMinutes} মিনিট আগে কল`, `Call ${prayerMinutes} minutes before each prayer`)}</span>
            <span className="block text-xs text-gray-500 dark:text-slate-400">{L("শুরু থেকেই চালু। নামাজ পড়া হয়েছে বলে চিহ্নিত করলে সেই ওয়াক্তের কল আর আসবে না।", "On from the start. Once you mark a prayer as prayed, its call is not made.")}</span>
          </span>
          <input type="checkbox" role="switch" className="h-5 w-5 accent-emerald-600" checked={prayerCall} onChange={togglePrayerCall} aria-label={L("নামাজের কল", "Prayer call")} />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <span>
            <span className="block font-medium">{L("কাজের ভয়েস কল", "Task voice calls")}</span>
            <span className="block text-xs text-gray-500 dark:text-slate-400">{L("বন্ধ করলে কাজের কল বন্ধ হবে; সাধারণ রিমাইন্ডার চলবে।", "When off, task calls stop but ordinary reminders continue.")}</span>
          </span>
          <input type="checkbox" role="switch" className="h-5 w-5 accent-emerald-600" checked={taskCalls} onChange={(e) => saveCallPrefs({ taskCalls: e.target.checked })} aria-label={L("কাজের ভয়েস কল", "Task voice calls")} />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <span>
            <span className="block font-medium">{L("নামাজের কত মিনিট আগে কল", "Prayer call: minutes before the waqt")}</span>
            <span className="block text-xs text-gray-500 dark:text-slate-400">{L("প্রতি ওয়াক্তের জন্য একই সময়", "Same for every prayer")}</span>
          </span>
          <select value={prayerMinutes} onChange={(e) => savePrayerMinutes(Number(e.target.value))} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-800" aria-label={L("নামাজের কত মিনিট আগে কল", "Prayer call minutes")}>
            {[1, 2, 5, 10, 15, 20, 25, 30, 45, 60].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <div className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <span className="block font-medium">{L("কাজের কলের সময় (সব কাজের জন্য)", "Task call times (all tasks)")}</span>
          <span className="mb-2 block text-xs text-gray-500 dark:text-slate-400">{L("সর্বোচ্চ ৪টি কল। কোনো কাজে আলাদা সময় চাইলে সেই কাজের ফর্মে ঠিক করুন।", "Up to 4 calls. For a different set on one task, change it in that task's form.")}</span>
          <CallTimesEditor value={offsets} onChange={(v) => saveCallPrefs({ offsets: v })} L={L} disabled={!taskCalls} />
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <span>
            <span className="block font-medium">{L("দিনে সর্বোচ্চ কাজের কল", "Maximum task calls per day")}</span>
            <span className="block text-xs text-gray-500 dark:text-slate-400">{L("একই দিনে সব কাজ মিলিয়ে সর্বোচ্চ কতটি কল আসবে।", "Maximum number of task calls across all tasks in one day.")}</span>
          </span>
          <select value={dailyCallLimit} onChange={(e) => saveCallPrefs({ dailyCallLimit: Number(e.target.value) })} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-800" aria-label={L("দিনে সর্বোচ্চ কাজের কল", "Maximum task calls per day")}>
            {[4, 8, 12, 20, 30, 50].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <div className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
          <p className="flex items-center gap-2 font-medium"><FaMobileAlt />{L("অ্যান্ড্রয়েড অ্যাপ (নেটিভ ইনকামিং কল)", "Android app (native incoming call)")}</p>
          <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">
            {L("লক স্ক্রিনে ও অ্যাপ বন্ধ থাকলেও কল স্ক্রিন দেখাতে অ্যাপটি এই অ্যাকাউন্টে একবার যুক্ত করুন। যুক্ত না থাকলে পোর্টাল খোলা থাকলে বা নোটিফিকেশনে কল আসবে।",
              "Link the app once to get the call screen on the lock screen and when the app is closed. Without it, calls ring while the portal is open or as a notification.")}
          </p>
          {devices.map((d) => (
            <div key={d.id} className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm dark:bg-slate-800">
              <span>
                {d.model || "Android"} · {L("শেষ দেখা", "last seen")} {fmt(d.last_seen_at)}
                {(d.can_exact_alarm === false || d.can_full_screen === false || d.can_notify === false) && (
                  <span className="block text-xs text-amber-600">{L("অ্যাপে কিছু অনুমতি বন্ধ আছে (সময়মতো অ্যালার্ম / ফুল-স্ক্রিন কল / নোটিফিকেশন)", "Some permissions are off in the app (exact alarms / full-screen call / notifications)")}</span>
                )}
              </span>
              <button type="button" onClick={() => remove(d.id)} className="text-red-600" aria-label={L("সরান", "Remove")}><FaTrash /></button>
            </div>
          ))}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="button" onClick={link} disabled={busy}>{app ? L("এই অ্যাপটি যুক্ত করুন", "Link this app") : L("লিংক কোড তৈরি করুন", "Create a link code")}</Button>
            {code && (
              <span className="text-sm">
                {L("কোড", "Code")}: <b className="font-mono tracking-widest">{code.code}</b> · {L("১০ মিনিট বৈধ", "valid for 10 minutes")}
                {!app && <span className="block text-xs text-gray-500">{L("অ্যান্ড্রয়েড অ্যাপ খুলে রুটিন সেটিংসে এসে \"এই অ্যাপটি যুক্ত করুন\" চাপুন।", "Open the Android app, go to Routine settings and tap \"Link this app\".")}</span>}
              </span>
            )}
          </div>
        </div>
        {calls.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">{L("সাম্প্রতিক কল", "Recent calls")}</p>
            <ul className="space-y-2 text-sm">
              {calls.map((c) => (
                <li key={c.id} className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-slate-800">
                  <span className="font-medium">{c.title}</span> · {fmt(c.scheduled_at)} · {L(...(STATUS[c.status] || [c.status, c.status]))}
                  {c.summary && <span className="mt-1 block text-gray-600 dark:text-slate-300">{c.summary}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-gray-500 dark:text-slate-400">
          {L("সীমাবদ্ধতা: ফোন বন্ধ, ইন্টারনেট না থাকা, অ্যাপ জোর করে বন্ধ (Force stop) করা, নোটিফিকেশন বা মাইক্রোফোনের অনুমতি বন্ধ থাকলে কল আসার নিশ্চয়তা নেই। কল না ধরলেও মেসেজ ও অন্যান্য রিমাইন্ডার যথারীতি আসবে।",
            "Limits: a call cannot be guaranteed when the phone is off, offline, the app was force-stopped, or notifications/microphone are blocked. Messages and other reminders still arrive.")}
        </p>
      </div>
    </Card>
  );
}
