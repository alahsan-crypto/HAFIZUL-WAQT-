/* eslint-disable react/prop-types */
// Routine settings: AI interactive voice call — link the Android app for native incoming calls,
// see linked phones and recent calls with their summaries.
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaMobileAlt, FaPhone, FaTrash } from "react-icons/fa";
import { useNamazOptional } from "../namaz/context/NamazContext";
import { Button, Card } from "../waqt/components/kit";
import { inAndroidApp, voiceCall } from "./api";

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
  const app = inAndroidApp();

  const load = useCallback(async () => {
    if (!supabase) return;
    const [{ data: d }, { data: c }] = await Promise.all([
      supabase.from("hw_call_devices").select("id,model,app_version,os_version,can_exact_alarm,can_full_screen,can_notify,last_seen_at,created_at").is("revoked_at", null).order("created_at", { ascending: false }),
      supabase.from("hw_voice_calls").select("id,title,status,scheduled_at,summary,end_reason").order("scheduled_at", { ascending: false }).limit(10),
    ]);
    setDevices(d || []);
    setCalls(c || []);
    if (app) localStorage.setItem("hw-native-call-linked", (d || []).length ? "1" : "0");
  }, [supabase, app]);
  useEffect(() => { load(); }, [load]);

  const link = async () => {
    setBusy(true);
    const r = await voiceCall(supabase, "link_code");
    setBusy(false);
    if (!r.ok) { toast.error(r.error || "error"); return; }
    setCode(r);
    if (app) window.location.href = r.deep_link;
  };
  const remove = async (id) => {
    const { error } = await supabase.rpc("hw_call_device_revoke", { _id: id });
    if (error) toast.error(error.message); else { toast.success(L("ফোন সরানো হয়েছে", "Phone removed")); load(); }
  };
  const fmt = (iso) => new Date(iso).toLocaleString(en ? "en-GB" : "bn-BD", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

  return (
    <Card>
      <div className="space-y-4" id="ai-call">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white"><FaPhone className="text-primary" />{L("AI ইন্টারঅ্যাকটিভ ভয়েস কল", "AI interactive voice call")}</h2>
        <p className="text-sm text-gray-600 dark:text-slate-300">
          {L("যে রিমাইন্ডারে \"AI ভয়েস কল\" চালু করবেন, কাজ শুরুর ঠিক ১ মিনিট আগে HAFIZUL WAQT (09000000000) আপনাকে কল করবে। আপনি বাংলা বা ইংরেজিতে কথা বলে উত্তর দিতে পারবেন।",
            "For reminders with \"AI voice call\" switched on, HAFIZUL WAQT (09000000000) calls you exactly one minute before the start. Talk back in Bengali or English.")}
        </p>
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
            <p className="mb-2 text-sm font-medium">{L("সাম্প্রতিক AI কল", "Recent AI calls")}</p>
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
