// HAFIZUL WAQT — devices, channels, defaults for new activities, queue and delivery log.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { FaBell, FaListUl, FaMosque, FaSave } from "react-icons/fa";
import { useNamaz } from "../../namaz/context/NamazContext";
import { useWaqt } from "../context/WaqtContext";
import { useL } from "../lib/useL";
import { Badge, Button, Card, Field, PageHeader, Toggle, inputCls, usePageTitle } from "../components/kit";
import PushCard from "../components/PushCard";
import { fmtClock, fmtDate, localDate, numL } from "../lib/activities";

const ADVANCE = [120, 60, 30, 15, 10, 5, 1];
const KIND = {
  hw_before: ["আগাম রিমাইন্ডার", "Advance reminder"], hw_start: ["শুরুর সময় — হাজিরা", "Start — check-in"], hw_start_followup: ["শুরু হয়েছে কি?", "Started yet?"],
  hw_snooze: ["আবার মনে করানো", "Snoozed"], hw_end: ["শেষ — রিপোর্ট", "End — report"], hw_end_followup: ["রিপোর্ট বাকি", "Report reminder"], hw_summary: ["দিনের সারাংশ", "Daily summary"], hw_test: ["পরীক্ষা", "Test"],
};
const chan = (c, L) => (c === "push" ? L("ডিভাইস", "Device") : c === "in_app" ? L("ইনবক্স", "Inbox") : L("ইমেইল", "Email"));

function Defaults() {
  const { prefs, savePrefs } = useWaqt();
  const { L, lang } = useL();
  const [f, setF] = useState(prefs);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(prefs), [prefs]);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const toggle = (k, v) => set({ [k]: (f[k] || []).includes(v) ? f[k].filter((x) => x !== v) : [...(f[k] || []), v] });
  const save = async (e) => {
    e.preventDefault();
    if (!(f.default_channels || []).length) return toast.error(L("অন্তত একটি মাধ্যম বেছে নিন", "Pick at least one channel"));
    setBusy(true);
    try {
      await savePrefs({ default_advance: [...(f.default_advance || [])].sort((a, b) => b - a), default_repeat_every: f.default_repeat_every, default_max_reminders: f.default_max_reminders, default_channels: f.default_channels, sound: f.sound, vibrate: f.vibrate });
      toast.success(L("নতুন কাজের ডিফল্ট সংরক্ষিত", "Defaults for new activities saved"));
    } catch (er) { toast.error(er?.message || String(er)); } finally { setBusy(false); }
  };
  return (
    <Card>
      <form onSubmit={save} className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{L("নতুন কাজের ডিফল্ট রিমাইন্ডার", "Default reminders for new activities")}</h2>
          <p className="text-xs text-gray-500">{L("প্রতিটি কাজে আলাদাভাবে বদলানো যায়।", "Each activity can override these.")}</p>
        </div>
        <Field label={L("কত মিনিট আগে", "Minutes before")}>
          <div className="flex flex-wrap gap-1.5">
            {ADVANCE.map((m) => (
              <button key={m} type="button" onClick={() => toggle("default_advance", m)} className={`rounded-full border px-3 py-1 text-xs font-medium ${(f.default_advance || []).includes(m) ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 dark:border-slate-600"}`}>{numL(m, lang)} {L("মি.", "min")}</button>
            ))}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={L("শুরু পর্যন্ত প্রতি কত মিনিটে (০ = বন্ধ)", "Repeat every N min until start (0 = off)")}><input type="number" min="0" max="240" className={inputCls} value={f.default_repeat_every} onChange={(e) => set({ default_repeat_every: e.target.value })} /></Field>
          <Field label={L("সর্বোচ্চ আগাম রিমাইন্ডার", "Max advance reminders")}><input type="number" min="1" max="50" className={inputCls} value={f.default_max_reminders} onChange={(e) => set({ default_max_reminders: e.target.value })} /></Field>
        </div>
        <Field label={L("মাধ্যম", "Channels")}>
          <div className="flex flex-wrap gap-2">
            {["push", "in_app", "email"].map((c) => (
              <label key={c} className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-sm dark:border-slate-700"><input type="checkbox" className="checkbox checkbox-sm checkbox-primary" checked={(f.default_channels || []).includes(c)} onChange={() => toggle("default_channels", c)} />{chan(c, L)}</label>
            ))}
          </div>
        </Field>
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle label={L("শব্দ", "Sound")} checked={Boolean(f.sound)} onChange={(v) => set({ sound: v })} />
          <Toggle label={L("ভাইব্রেশন", "Vibration")} description={L("সমর্থিত ফোনে", "On supported phones")} checked={Boolean(f.vibrate)} onChange={(v) => set({ vibrate: v })} />
        </div>
        <Button type="submit" disabled={busy}><FaSave />{L("সংরক্ষণ করুন", "Save")}</Button>
      </form>
    </Card>
  );
}

function EmailChannel() {
  const { supabase, user, emailVerified } = useNamaz();
  const { L } = useL();
  const [p, setP] = useState(null);
  useEffect(() => { if (user) supabase.from("notification_preferences").select("email_enabled,email_consent_at,in_app_enabled").eq("user_id", user.id).maybeSingle().then(({ data }) => setP(data || {})); }, [supabase, user]);
  const setEmail = async (on) => {
    const row = { user_id: user.id, email_enabled: on };
    if (on) row.email_consent_at = p?.email_consent_at || new Date().toISOString();
    const { error } = await supabase.from("notification_preferences").upsert(row, { onConflict: "user_id" });
    if (error) return toast.error(error.message);
    setP((x) => ({ ...x, ...row }));
    await supabase.rpc("hw_plan_mine");
    toast.success(on ? L("ইমেইল চালু", "Email on") : L("ইমেইল বন্ধ", "Email off"));
  };
  if (!p) return null;
  return (
    <Card>
      <h2 className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">{L("ইমেইল (ঐচ্ছিক)", "Email (optional)")}</h2>
      <Toggle label={L("যে কাজে ‘ইমেইল’ বেছে নেওয়া আছে, সেগুলোর বার্তা ইমেইলেও পাঠান", "Also email activities that have ‘Email’ selected")} description={emailVerified ? user.email : L("ইমেইল যাচাই করা থাকতে হবে", "Your email must be verified")} checked={Boolean(p.email_enabled)} onChange={setEmail} />
      <p className="mt-2 text-xs text-gray-500">{L("অ্যাপের ইনবক্সে (আপনার আইডিতে) সব বার্তা সবসময় জমা থাকে।", "Every message is always kept in your in-app inbox (your ID).")}</p>
    </Card>
  );
}

export default function Notifications() {
  const { tz, fetchUpcomingJobs, fetchDeliveryLog, activityById, version } = useWaqt();
  const { L, lang } = useL();
  usePageTitle(L("নোটিফিকেশন", "Notifications"));
  const [jobs, setJobs] = useState([]);
  const [log, setLog] = useState([]);
  const [tab, setTab] = useState("upcoming");
  useEffect(() => { fetchUpcomingJobs(40).then(setJobs).catch(() => {}); fetchDeliveryLog(40).then(setLog).catch(() => {}); }, [fetchUpcomingJobs, fetchDeliveryLog, version]);
  const today = localDate(new Date(), tz);
  const when = (d) => `${localDate(new Date(d), tz) !== today ? `${fmtDate(localDate(new Date(d), tz), lang)} ` : ""}${fmtClock(d, tz, lang)}`;

  return (
    <div className="space-y-5">
      <PageHeader icon={<FaBell />} title={L("নোটিফিকেশন", "Notifications")} subtitle={L("আসল ডিভাইস নোটিফিকেশন, মাধ্যম, ডিফল্ট ও ডেলিভারি লগ", "Real device notifications, channels, defaults and delivery log")} />
      <PushCard />
      <div className="grid gap-5 lg:grid-cols-2">
        <Defaults />
        <div className="space-y-5">
          <EmailChannel />
          <Card>
            <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white"><FaMosque className="text-brand-600" />{L("নামাজের রিমাইন্ডার", "Prayer reminders")}</h2>
            <p className="text-sm text-gray-600 dark:text-slate-300">{L("পাঁচ ওয়াক্তের রিমাইন্ডার, মসজিদ ও জামাতের সময় নামাজ মডিউলে আলাদাভাবে সেট করা হয়। একই ডিভাইস নোটিফিকেশন দুটোতেই কাজ করে।", "Five-prayer reminders, mosque and jamaat times are set separately in the prayer module. The same device notifications serve both.")}</p>
            <Link to="/namaz/notifications" className="btn btn-outline btn-sm mt-3 rounded-xl">{L("নামাজের রিমাইন্ডার সেটিংস", "Prayer reminder settings")}</Link>
          </Card>
        </div>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white"><FaListUl />{L("নোটিফিকেশন সারি", "Notification queue")}</h2>
          <div className="join">
            <button type="button" className={`btn join-item btn-sm ${tab === "upcoming" ? "btn-primary text-white" : ""}`} onClick={() => setTab("upcoming")}>{L("আসন্ন", "Upcoming")} ({numL(jobs.length, lang)})</button>
            <button type="button" className={`btn join-item btn-sm ${tab === "log" ? "btn-primary text-white" : ""}`} onClick={() => setTab("log")}>{L("ডেলিভারি লগ", "Delivery log")}</button>
          </div>
        </div>
        {tab === "upcoming" ? (
          jobs.length ? (
            <ul className="divide-y divide-gray-100 dark:divide-slate-700">
              {jobs.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="w-28 shrink-0 font-mono text-xs text-gray-600 dark:text-slate-300">{when(j.scheduled_at)}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{j.payload?.title || activityById.get(j.payload?.activity_id)?.title || "—"}</span>
                  <Badge tone="slate">{KIND[j.kind]?.[lang === "bn" ? 0 : 1] || j.kind}</Badge>
                  <Badge tone={j.channel === "push" ? "emerald" : "blue"}>{chan(j.channel, L)}</Badge>
                  {j.status === "retry" && <Badge tone="amber">{L("পুনরায় চেষ্টা", "Retrying")}</Badge>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">{L("পরবর্তী ৩৬ ঘণ্টায় কোনো কাজের নোটিফিকেশন সারিতে নেই।", "No activity notifications queued for the next 36 hours.")}</p>
        ) : log.length ? (
          <ul className="divide-y divide-gray-100 dark:divide-slate-700">
            {log.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="w-28 shrink-0 font-mono text-xs text-gray-600 dark:text-slate-300">{when(r.created_at)}</span>
                <span className="min-w-0 flex-1 truncate">{r.notification_jobs?.payload?.title || KIND[r.notification_jobs?.kind]?.[lang === "bn" ? 0 : 1] || r.notification_jobs?.kind || "—"}</span>
                <Badge tone="slate">{chan(r.channel, L)}</Badge>
                <Badge tone={r.status === "sent" ? "green" : r.status === "skipped" ? "slate" : "red"}>{r.status}</Badge>
                {r.error && <span className="w-full truncate ps-28 text-xs text-gray-500">{r.error}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-gray-500">{L("এখনো কোনো ডেলিভারি হয়নি।", "No deliveries yet.")}</p>}
      </Card>
    </div>
  );
}
