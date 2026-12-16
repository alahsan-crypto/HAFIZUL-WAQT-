/* eslint-disable react/prop-types */
// Admin → "Telegram বট": the AL AHSAN NAMAZ bot's real state and controls.
// Numbers come from the database (tg_admin_* RPCs) and from Telegram itself (getMe / getWebhookInfo
// through the telegram-admin function). Anything not measured shows "NOT AVAILABLE".
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FiRefreshCw, FiSend } from "react-icons/fi";
import { FaTelegramPlane } from "react-icons/fa";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, SectionTitle, Spinner, Toggle, inputCls } from "../components/ui";

const NA = "NOT AVAILABLE";
const show = (v, s = "") => (v === null || v === undefined || v === "" ? NA : `${typeof v === "number" ? v.toLocaleString() : v}${s}`);
const when = (d) => (d ? new Date(d).toLocaleString("en-GB", { timeZone: "Asia/Dhaka" }) : NA);
const PRAYERS = [["fajr", "ফজর"], ["dhuhr", "যোহর"], ["asr", "আসর"], ["maghrib", "মাগরিব"], ["isha", "এশা"]];
const DEFAULT_TEMPLATES = {
  prayer_bn: "🕌 {prayer} এর ওয়াক্ত শুরু হয়েছে\n\n🕐 সময়: {time}\n📍 এলাকা: {location}\n📅 {date}\n\nনামাজের প্রস্তুতি নিন। আল্লাহ আমাদের নামাজ কবুল করুন।",
  prayer_en: "🕌 It is time for {prayer}\n\n🕐 Time: {time}\n📍 Location: {location}\n📅 {date}\n\nPlease prepare for the prayer. May Allah accept our salah.",
};

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-slate-700">
      <p className="text-xs text-gray-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${value === NA ? "text-gray-400 text-sm" : "text-primary"}`}>{value}</p>
    </div>
  );
}

async function invokeAdmin(supabase, body) {
  const { data, error } = await supabase.functions.invoke("telegram-admin", { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep */ }
    throw new Error(msg);
  }
  return data;
}

export default function TelegramAdmin() {
  const { supabase, lang } = useNamaz();
  const L = (bn, en) => (lang === "en" ? en : bn);
  const [bot, setBot] = useState(null);
  const [ov, setOv] = useState(null);
  const [form, setForm] = useState(null);
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState("");
  const [logs, setLogs] = useState([]);
  const [logStatus, setLogStatus] = useState("");
  const [busy, setBusy] = useState("");

  const loadOverview = useCallback(async () => {
    const { data, error } = await supabase.rpc("tg_admin_overview");
    if (error) return toast.error(error.message);
    setOv(data);
    const s = data?.settings || {};
    setForm({
      enabled: s.enabled !== false,
      prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true, ...(s.prayers || {}) },
      daily_timetable_time: s.daily_timetable_time || "04:00", daily_content_time: s.daily_content_time || "07:00",
      welcome_bn: s.welcome_bn || "", welcome_en: s.welcome_en || "",
      templates: { ...DEFAULT_TEMPLATES, ...(s.templates || {}) },
    });
  }, [supabase]);
  const loadBot = useCallback(async () => {
    try { setBot(await invokeAdmin(supabase, { action: "status" })); } catch (e) { setBot({ ok: false, error: e.message }); }
  }, [supabase]);
  const loadUsers = useCallback(async () => {
    const { data, error } = await supabase.rpc("tg_admin_users", { _q: q || null, _limit: 50, _offset: 0 });
    if (error) return toast.error(error.message);
    setUsers(data || []);
  }, [supabase, q]);
  const loadLogs = useCallback(async () => {
    const { data, error } = await supabase.rpc("tg_admin_logs", { _status: logStatus || null, _limit: 50, _offset: 0 });
    if (error) return toast.error(error.message);
    setLogs(data || []);
  }, [supabase, logStatus]);

  useEffect(() => { if (supabase) { loadOverview(); loadBot(); } }, [supabase, loadOverview, loadBot]);
  useEffect(() => { if (supabase) loadUsers(); }, [supabase, loadUsers]);
  useEffect(() => { if (supabase) loadLogs(); }, [supabase, loadLogs]);

  const run = async (action, okMsg) => {
    setBusy(action);
    try {
      const r = await invokeAdmin(supabase, { action, language: lang === "en" ? "en" : "bn" });
      if (r?.ok === false) toast.error(r.error || r.status || "failed"); else toast.success(okMsg(r));
      loadBot(); loadOverview(); loadLogs();
    } catch (e) { toast.error(e.message); }
    setBusy("");
  };

  const save = async () => {
    setBusy("save");
    const { error } = await supabase.rpc("tg_admin_save_settings", { _value: form });
    setBusy("");
    if (error) return toast.error(error.message);
    toast.success(L("সংরক্ষিত", "Saved"));
    loadOverview();
  };

  const disconnect = async (u) => {
    if (!window.confirm(L(`${u.email || u.full_name}-এর Telegram বিচ্ছিন্ন করবেন?`, `Disconnect Telegram for ${u.email || u.full_name}?`))) return;
    const { error } = await supabase.rpc("tg_admin_disconnect", { _user: u.user_id });
    if (error) return toast.error(error.message);
    toast.success(L("বিচ্ছিন্ন হয়েছে", "Disconnected")); loadUsers(); loadOverview();
  };

  if (!ov || !form) return <Spinner />;
  const wh = bot?.webhook;
  const prayersToday = ov.by_prayer_today || {};

  return (
    <div className="space-y-4">
      <Card>
        <SectionTitle right={<Button variant="ghost" onClick={() => { loadBot(); loadOverview(); }}><FiRefreshCw aria-hidden />{L("রিফ্রেশ", "Refresh")}</Button>}>
          <span className="inline-flex items-center gap-2"><FaTelegramPlane aria-hidden className="text-[#229ED9]" />{L("Telegram বট", "Telegram bot")}</span>
        </SectionTitle>
        {!bot ? <Spinner /> : bot.ok === false ? <Notice tone="red">{bot.error}</Notice> : !bot.configured ? (
          <Notice tone="gold">
            {L("বটের token এখনো দেওয়া হয়নি। GitHub → Settings → Secrets and variables → Actions-এ TELEGRAM_BOT_TOKEN যোগ করে \"Setup Namaz backend\" workflow চালান।", "The bot token is not set. Add TELEGRAM_BOT_TOKEN in GitHub → Settings → Secrets and variables → Actions, then run the \"Setup Namaz backend\" workflow.")}
          </Notice>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={L("বট", "Bot")} value={bot.bot ? `@${bot.bot.username}` : show(bot.bot_error)} />
            <Stat label={L("Telegram API সাড়া (এখন মাপা)", "Telegram API response (measured now)")} value={show(bot.api_ms, " ms")} />
            <Stat label="Webhook" value={!wh ? NA : wh.url_matches ? L("নিবন্ধিত", "Registered") : wh.has_url ? L("অন্য URL!", "Other URL!") : L("নিবন্ধিত নয়", "Not registered")} />
            <Stat label={L("Telegram-এ জমে থাকা আপডেট", "Updates waiting at Telegram")} value={show(wh?.pending_update_count)} />
          </div>
        )}
        {wh?.last_error_message && <p className="mt-2 text-xs text-red-600">{L("Webhook-এর শেষ ত্রুটি", "Last webhook error")}: {wh.last_error_message} ({when(wh.last_error_date)})</p>}
        {bot?.secrets && (
          <p className="mt-2 text-xs text-gray-500 dark:text-slate-400">
            {Object.entries(bot.secrets).map(([k, v]) => <span key={k} className="me-3">{v ? "✓" : "✗"} {k}</span>)}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" disabled={Boolean(busy) || !bot?.configured} onClick={() => run("register", (r) => L(`Webhook নিবন্ধিত: @${r.bot}`, `Webhook registered: @${r.bot}`))}>{L("Webhook ও কমান্ড নিবন্ধন", "Register webhook and commands")}</Button>
          <Button variant="outline" disabled={Boolean(busy) || !bot?.configured} onClick={() => run("test_me", () => L("পরীক্ষামূলক বার্তা পাঠানো হয়েছে", "Test message sent"))}><FiSend aria-hidden />{L("আমার Telegram-এ পরীক্ষামূলক বার্তা", "Test message to my Telegram")}</Button>
          <Button variant="ghost" disabled={Boolean(busy)} onClick={() => run("replan", (r) => L(`${r.inserted ?? 0}টি নতুন বার্তা পরিকল্পিত`, `${r.inserted ?? 0} new messages planned`))}>{L("এখনই পরিকল্পনা করুন", "Plan now")}</Button>
        </div>
      </Card>

      <Card>
        <SectionTitle>{L("আজ (ঢাকা সময়)", "Today (Dhaka time)")}</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label={L("যুক্ত ব্যবহারকারী", "Connected users")} value={show(ov.connected)} />
          <Stat label={L("নোটিফিকেশন চালু", "Notifications on")} value={show(ov.notifications_on)} />
          <Stat label={L("বট ব্লক করেছেন", "Blocked the bot")} value={show(ov.blocked)} />
          <Stat label={L("বিচ্ছিন্ন", "Disconnected")} value={show(ov.disconnected)} />
          <Stat label={L("Telegram লগইন", "Telegram logins")} value={show(ov.login_identities)} />
          <Stat label={L("আজ পাঠানো", "Sent today")} value={show(ov.sent_today)} />
          <Stat label={L("আজ ব্যর্থ", "Failed today")} value={show(ov.failed_today)} />
          <Stat label={L("আজ বাদ", "Skipped today")} value={show(ov.skipped_today)} />
          <Stat label={L("অপেক্ষমাণ", "Waiting")} value={show(ov.waiting)} />
          <Stat label={L("আবার চেষ্টা হবে", "Retrying")} value={show(ov.retrying)} />
          <Stat label={L("গড় দেরি (আজ)", "Average delay (today)")} value={show(ov.avg_delay_seconds_today, " s")} />
          <Stat label={L("পরের বার্তা", "Next message")} value={when(ov.next_job_at)} />
        </div>
        <p className="mt-3 text-sm">
          {PRAYERS.map(([k, bn]) => <span key={k} className="me-4">{bn}: <strong>{prayersToday[k] ?? 0}</strong></span>)}
        </p>
        <p className="mt-2 text-xs text-gray-500 dark:text-slate-400">
          {L("গত ২৪ ঘণ্টা", "Last 24 hours")}: {L("আপডেট", "updates")} {show(ov.updates_24h)} · {L("ত্রুটি", "errors")} {show(ov.update_errors_24h)} · {L("সীমা ছাড়ানো", "rate-limited")} {show(ov.rate_limited_24h)} · {L("গড় প্রক্রিয়া", "avg handling")} {show(ov.avg_update_ms_24h, " ms")} · {L("শেষ আপডেট", "last update")} {when(ov.last_update_at)}
        </p>
        {Object.keys(ov.commands_24h || {}).length > 0 && (
          <p className="mt-1 text-xs text-gray-500">{Object.entries(ov.commands_24h).map(([c, n]) => `/${c} ${n}`).join(" · ")}</p>
        )}
      </Card>

      <Card>
        <SectionTitle>{L("সেটিংস", "Settings")}</SectionTitle>
        <div className="space-y-3">
          <Toggle label={L("Telegram বট চালু", "Telegram bot on")} description={L("বন্ধ করলে বট কাউকে নির্ধারিত বার্তা পাঠাবে না (কমান্ডের উত্তর দেবে)।", "When off, no scheduled messages are sent (commands still answer).")} checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} />
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {PRAYERS.map(([k, bn]) => (
              <label key={k} className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={form.prayers[k] !== false} onChange={(e) => setForm({ ...form, prayers: { ...form.prayers, [k]: e.target.checked } })} />{bn}</label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={L("দৈনিক সময়সূচির সময় (ঢাকা)", "Daily timetable time (Dhaka)")}><input type="time" className={inputCls} value={form.daily_timetable_time} onChange={(e) => setForm({ ...form, daily_timetable_time: e.target.value })} /></Field>
            <Field label={L("দৈনিক আয়াত/হাদিসের সময় (ঢাকা)", "Daily verse/hadith time (Dhaka)")}><input type="time" className={inputCls} value={form.daily_content_time} onChange={(e) => setForm({ ...form, daily_content_time: e.target.value })} /></Field>
          </div>
          <Field label={L("নামাজের বার্তা (বাংলা)", "Prayer message (Bangla)")} hint="{prayer} {time} {location} {date}">
            <textarea rows={6} className={inputCls} value={form.templates.prayer_bn} onChange={(e) => setForm({ ...form, templates: { ...form.templates, prayer_bn: e.target.value } })} />
          </Field>
          <Field label={L("নামাজের বার্তা (ইংরেজি)", "Prayer message (English)")} hint="{prayer} {time} {location} {date}">
            <textarea rows={6} className={inputCls} value={form.templates.prayer_en} onChange={(e) => setForm({ ...form, templates: { ...form.templates, prayer_en: e.target.value } })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={L("স্বাগত বার্তা (বাংলা)", "Welcome (Bangla)")}><textarea rows={2} className={inputCls} value={form.welcome_bn} onChange={(e) => setForm({ ...form, welcome_bn: e.target.value })} /></Field>
            <Field label={L("স্বাগত বার্তা (ইংরেজি)", "Welcome (English)")}><textarea rows={2} className={inputCls} value={form.welcome_en} onChange={(e) => setForm({ ...form, welcome_en: e.target.value })} /></Field>
          </div>
          <Button onClick={save} disabled={busy === "save"}>{L("সংরক্ষণ", "Save")}</Button>
        </div>
      </Card>

      <Card>
        <SectionTitle>{L("ব্যবহারকারী", "Users")}</SectionTitle>
        <input className={`${inputCls} mb-3`} placeholder={L("ইমেইল, নাম, আইডি বা @username", "Email, name, ID or @username")} value={q} onChange={(e) => setQ(e.target.value.replace(/^@/, ""))} />
        <div className="overflow-x-auto">
          <table className="table table-sm">
            <thead><tr><th>{L("ব্যবহারকারী", "User")}</th><th>Telegram</th><th>{L("অবস্থা", "State")}</th><th>{L("শেষ বার্তা", "Last message")}</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.user_id}>
                  <td><div className="text-sm">{u.full_name || "—"}</div><div className="text-xs text-gray-500">{u.email}{u.member_id ? ` · ${u.member_id}` : ""}</div></td>
                  <td className="text-sm">{u.telegram_username ? `@${u.telegram_username}` : u.telegram_name || "—"}</td>
                  <td className="text-xs">{!u.is_active ? L("বিচ্ছিন্ন", "Disconnected") : u.blocked ? L("ব্লক করেছেন", "Blocked") : u.preferences?.enabled === false ? L("বন্ধ রেখেছেন", "Turned off") : L("চালু", "On")}</td>
                  <td className="text-xs">{u.last_status ? `${u.last_status} · ${when(u.last_at)}` : "—"}{u.last_error ? <div className="text-red-600">{u.last_error}</div> : null}</td>
                  <td>{u.is_active && <Button variant="ghost" onClick={() => disconnect(u)}>{L("বিচ্ছিন্ন", "Disconnect")}</Button>}</td>
                </tr>
              ))}
              {!users.length && <tr><td colSpan={5} className="text-center text-sm text-gray-500">{L("কেউ যুক্ত হননি", "Nobody connected yet")}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <SectionTitle right={
          <select className="select select-bordered select-sm" value={logStatus} onChange={(e) => setLogStatus(e.target.value)}>
            <option value="">{L("সব", "All")}</option><option value="sent">sent</option><option value="failed">failed</option><option value="skipped">skipped</option><option value="retry">retry</option>
          </select>
        }>{L("ডেলিভারি লগ", "Delivery log")}</SectionTitle>
        <div className="overflow-x-auto">
          <table className="table table-sm">
            <thead><tr><th>{L("সময়", "Time")}</th><th>{L("ব্যবহারকারী", "User")}</th><th>{L("ধরন", "Kind")}</th><th>{L("অবস্থা", "Status")}</th><th>{L("বিস্তারিত", "Details")}</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="text-xs">{when(l.created_at)}</td>
                  <td className="text-xs">{l.email || "—"}</td>
                  <td className="text-xs">{l.kind}{l.prayer ? ` · ${l.prayer}` : ""}</td>
                  <td className="text-xs">{l.status}{l.attempt > 1 ? ` (#${l.attempt})` : ""}</td>
                  <td className="text-xs">{l.error ? <span className="text-red-600">{l.error}</span> : l.provider_message_id ? `message ${l.provider_message_id}` : "—"}</td>
                </tr>
              ))}
              {!logs.length && <tr><td colSpan={5} className="text-center text-sm text-gray-500">{L("এখনো কোনো বার্তা যায়নি", "No messages yet")}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
