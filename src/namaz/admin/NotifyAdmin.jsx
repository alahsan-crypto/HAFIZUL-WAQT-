/* eslint-disable react/prop-types */
// Super admin: "নোটিফিকেশন ও ইমেইল" — per-prayer rules, preview, test, manual
// send, adhan audio, Gmail daily limit and delivery logs; plus scheduled
// announcements (channels, date-time, edit, cancel, send now). Bangla only.
// All times are shown and entered in Asia/Dhaka.
import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useNamaz } from "../context/NamazContext";
import { Button, Card, Field, Notice, SectionTitle, Toggle, inputCls } from "../components/ui";
import { ADHAN_PLAY, DEFAULT_SNOOZE_MINUTES, RULE_PRAYERS, basePrayer, normalizeRule, renderRuleMessage, ruleOffsets, validateRule } from "../lib/rules";
import { computeDay } from "../lib/prayer";

const TZ = "Asia/Dhaka";
const bn = (n) => new Intl.NumberFormat("bn-BD").format(n);
const dhakaTime = (d) => (d ? new Intl.DateTimeFormat("bn-BD", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(d)) : "—");
const clock = (d) => (d ? new Intl.DateTimeFormat("bn-BD", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d) : "—");
/** "YYYY-MM-DDTHH:mm" (typed in Dhaka time) ⇄ ISO instant. */
const fromDhakaInput = (v) => (v ? new Date(`${v}:00+06:00`).toISOString() : null);
const toDhakaInput = (iso) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 6 * 3600000);
  return d.toISOString().slice(0, 16);
};
const PRAYER_BN = { fajr: "ফজর", dhuhr: "যোহর", asr: "আসর", maghrib: "মাগরিব", isha: "এশা", jumuah: "জুমা" };
const PLAY_BN = { none: "বাজবে না", first: "প্রথম মেসেজে", at_time: "ঠিক ওয়াক্ত/জামাতের সময়ের মেসেজে", all: "প্রতিটি মেসেজে" };
const ACTION_BN = { prayed: "পড়েছি (ট্র্যাকারে যোগ হবে)", snooze: "পরে মনে করান", link: "লিংক খুলবে" };
const VARS_HELP = "লেখায় ব্যবহার করা যায়: {{prayer}} ওয়াক্তের নাম, {{time}} সময়, {{minutes}} কত মিনিট, {{when}} আগে/পরে, {{location}} মসজিদ/এলাকা, {{date}} তারিখ।";

const blankRule = (prayer) => ({
  prayer, rule_type: "waqt", channels: ["push"], offset_minutes: 0, repeat_count: 1, repeat_interval_minutes: 5,
  title: "🕌 {{prayer}}-এর সময়", body: "{{prayer}}-এর সময় হয়েছে ({{time}})।", nasihat: "", email_subject: "",
  buttons: [{ label: "পড়েছি", action: "prayed" }, { label: "পরে মনে করান", action: "snooze", snooze_minutes: DEFAULT_SNOOZE_MINUTES }],
  adhan_audio_url: "", adhan_play: "none", is_active: true,
});

function timingText(r) {
  const off = Number(r.offset_minutes) || 0;
  const base = r.rule_type === "jamaat" ? "জামাতের" : "ওয়াক্তের";
  const start = off === 0 ? `ঠিক ${base} সময়ে` : `${base} ${bn(Math.abs(off))} মিনিট ${off < 0 ? "আগে" : "পরে"}`;
  const n = Number(r.repeat_count) || 1;
  return n > 1 ? `${start} শুরু, ${bn(Number(r.repeat_interval_minutes) || 5)} মিনিট পরপর মোট ${bn(n)} বার` : `${start}, ১ বার`;
}

async function callAdmin(supabase, body) {
  const { data, error } = await supabase.functions.invoke("admin-notify", { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (!data?.ok) throw new Error(data?.error || "সমস্যা হয়েছে");
  return data;
}

// ---------------------------------------------------------------- Gmail limit + stats
function EmailStats({ settings, saveSetting, reloadKey }) {
  const { supabase } = useNamaz();
  const [stats, setStats] = useState(null);
  const limits = settings.email_limits || { daily_limit: 500 };
  const load = useCallback(() => { callAdmin(supabase, { action: "email_stats" }).then(setStats).catch(() => setStats(null)); }, [supabase]);
  useEffect(() => { load(); }, [load, reloadKey]);
  const pct = stats ? Math.min(100, Math.round((stats.sent / stats.limit) * 100)) : 0;
  return (
    <Card>
      <SectionTitle right={<Button variant="outline" onClick={load}>↻ রিফ্রেশ</Button>}>📧 Gmail-এর আজকের হিসাব</SectionTitle>
      {stats ? (
        <>
          <div className="grid gap-3 sm:grid-cols-5">
            <Stat label="আজ পাঠানো" value={bn(stats.sent)} tone="text-green-600" />
            <Stat label="ব্যর্থ" value={bn(stats.failed)} tone="text-red-600" />
            <Stat label="বাদ পড়েছে" value={bn(stats.skipped)} />
            <Stat label="অপেক্ষমাণ" value={bn(stats.waiting)} />
            <Stat label="আজ আর পাঠানো যাবে" value={bn(stats.remaining)} tone="text-[#C9A227]" />
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-slate-800"><div className={`h-full ${pct >= 90 ? "bg-red-500" : "bg-[#C9A227]"}`} style={{ width: `${pct}%` }} /></div>
          <p className="mt-1 text-xs text-gray-500">দৈনিক সীমা {bn(stats.limit)} (বাংলাদেশ সময় রাত ১২টায় নতুন দিন শুরু)। সীমা পূর্ণ হলে ঘোষণার ইমেইল পরের দিন যাবে, আর সময়-নির্ভর রিমাইন্ডার ইমেইল বাদ পড়বে (push চলতে থাকবে)।</p>
        </>
      ) : <p className="text-sm text-gray-500">হিসাব আনা যাচ্ছে না। Edge Function “admin-notify” deploy হয়েছে কিনা দেখুন।</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="Gmail দৈনিক সীমা" hint="সাধারণ Gmail: ৫০০, Google Workspace: ২০০০">
          <input type="number" min="1" max="100000" className={inputCls} defaultValue={limits.daily_limit ?? 500}
            onBlur={(e) => { const v = Math.max(1, Math.round(Number(e.target.value) || 500)); if (v !== limits.daily_limit) saveSetting("email_limits", { ...limits, daily_limit: v }, false); }} />
        </Field>
      </div>
    </Card>
  );
}
const Stat = ({ label, value, tone = "" }) => (
  <div className="rounded-xl border border-gray-100 p-3 dark:border-slate-700"><p className="text-xs text-gray-500">{label}</p><p className={`text-xl font-bold ${tone}`}>{value}</p></div>
);

// ---------------------------------------------------------------- adhan audio picker
function AdhanAudioPicker({ value, onChange, defaultUrl }) {
  const { supabase } = useNamaz();
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const bucket = supabase.storage.from("adhan-audio");
  const load = useCallback(async () => {
    const { data } = await bucket.list("", { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    setFiles((data || []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ name: f.name, url: bucket.getPublicUrl(f.name).data.publicUrl })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);
  useEffect(() => { load(); }, [load]);
  const upload = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("audio/")) return toast.error("শুধু অডিও ফাইল (MP3/M4A/OGG/WAV) দিন");
    if (file.size > 10 * 1024 * 1024) return toast.error("ফাইল ১০ MB-এর কম হতে হবে");
    setBusy(true);
    const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+/, "");
    const path = `${Date.now()}-${safe || "adhan.mp3"}`;
    const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false });
    setBusy(false);
    if (error) return toast.error(`আপলোড হয়নি: ${error.message}`);
    toast.success("আজানের অডিও আপলোড হয়েছে");
    onChange(bucket.getPublicUrl(path).data.publicUrl);
    load();
  };
  const play = (url) => new Audio(url || defaultUrl).play().catch(() => toast.error("বাজানো যায়নি"));
  return (
    <div className="space-y-2">
      <select className={inputCls} value={files.some((f) => f.url === value) || !value ? value : "__custom"} onChange={(e) => onChange(e.target.value === "__custom" ? value || "https://" : e.target.value)}>
        <option value="">ডিফল্ট আজান ({defaultUrl})</option>
        {files.map((f) => <option key={f.url} value={f.url}>{f.name}</option>)}
        <option value="__custom">অন্য লিংক…</option>
      </select>
      {value && !files.some((f) => f.url === value) && <input className={inputCls} placeholder="https://…/adhan.mp3" value={value} onChange={(e) => onChange(e.target.value)} />}
      <div className="flex flex-wrap items-center gap-2">
        <label className={`btn btn-outline btn-sm ${busy ? "btn-disabled" : ""}`}>⬆️ {busy ? "আপলোড হচ্ছে…" : "অডিও আপলোড"}<input type="file" accept="audio/*" className="hidden" onChange={(e) => upload(e.target.files?.[0])} /></label>
        <Button variant="outline" className="!min-h-0 !py-1 text-sm" onClick={() => play(value)}>▶ শুনে দেখুন</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- preview
function RulePreview({ rule, sampleTime }) {
  const r = normalizeRule({ ...rule, id: rule.id || "preview" });
  const offsets = ruleOffsets(r);
  const payload = {
    prayer: basePrayer(r.prayer), prayer_key: r.prayer, prayer_time: sampleTime ? sampleTime.toISOString() : new Date().toISOString(), timezone: TZ,
    minutes: offsets[0], date: "", language: "bn", location: r.rule_type === "jamaat" ? "আপনার মসজিদ" : "ঢাকা",
  };
  const msg = renderRuleMessage(r, payload, { siteUrl: window.location.origin, actionUrls: { prayed: "#", snooze: "#" }, unsubscribeUrl: "#", manageUrl: "#" });
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {r.channels.includes("push") && (
        <div>
          <p className="mb-1 text-xs font-medium text-gray-500">📱 Push নোটিফিকেশন</p>
          <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="flex gap-2"><img src="/namaz-icon-192.png" alt="" className="h-8 w-8 rounded" /><div className="min-w-0"><p className="text-sm font-semibold">{msg.title}</p><p className="whitespace-pre-line text-xs text-gray-600 dark:text-slate-300">{msg.body}</p></div></div>
            <div className="mt-2 flex gap-2 border-t border-gray-100 pt-2 text-xs font-medium text-primary dark:border-slate-700">
              {[...(r.adhan_play !== "none" ? [{ label: "🔊 আজান শুনুন" }] : []), ...r.buttons].slice(0, 2).map((b, i) => <span key={i} className="rounded px-2 py-1 hover:bg-gray-50">{b.label}</span>)}
            </div>
          </div>
          {r.adhan_play !== "none" && <p className="mt-1 text-xs text-gray-500">অ্যাপ খোলা থাকলে আজান নিজে থেকে বাজবে। অ্যাপ বন্ধ থাকলে “আজান শুনুন” চাপলে অ্যাপ খুলে আজান বাজবে।</p>}
        </div>
      )}
      {r.channels.includes("email") && (
        <div>
          <p className="mb-1 text-xs font-medium text-gray-500">📧 ইমেইল · বিষয়: <span className="text-gray-800 dark:text-slate-100">{msg.subject}</span></p>
          <iframe title="ইমেইল প্রিভিউ" className="h-80 w-full rounded-xl border border-gray-200 bg-white dark:border-slate-700" sandbox="" srcDoc={msg.html} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- rule editor
function RuleEditor({ initial, onCancel, onSaved, defaultAdhan, todayTimes }) {
  const { supabase, user } = useNamaz();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const errs = validateRule({ ...f, offset_minutes: Number(f.offset_minutes), repeat_count: Number(f.repeat_count), repeat_interval_minutes: Number(f.repeat_interval_minutes) });
  const toggleChannel = (c) => set({ channels: f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c] });
  const setBtn = (i, patch) => set({ buttons: f.buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const sampleBase = todayTimes?.[basePrayer(f.prayer)] || null;
  const sendTimes = sampleBase ? ruleOffsets(f).map((m) => clock(new Date(sampleBase.getTime() + m * 60000))) : [];

  const save = async () => {
    if (errs.length) return toast.error(errs[0]);
    setBusy(true);
    const n = normalizeRule(f);
    const row = { prayer: n.prayer, rule_type: n.rule_type, channels: n.channels, offset_minutes: n.offset_minutes, repeat_count: n.repeat_count,
      repeat_interval_minutes: n.repeat_interval_minutes, title: n.title, body: n.body, nasihat: n.nasihat || null, email_subject: n.email_subject || null,
      buttons: n.buttons, adhan_audio_url: n.adhan_audio_url || null, adhan_play: n.adhan_play, is_active: n.is_active };
    const q = f.id ? supabase.from("notification_rules").update(row).eq("id", f.id) : supabase.from("notification_rules").insert({ ...row, created_by: user?.id });
    const { error } = await q;
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("নিয়ম সংরক্ষণ হয়েছে। অপেক্ষমাণ মেসেজ নতুন নিয়মে আপডেট হবে।");
    onSaved();
  };
  const test = async () => {
    if (errs.length) return toast.error(errs[0]);
    setBusy(true);
    try {
      const out = await callAdmin(supabase, { action: "test_rule", rule: { ...f, id: f.id || undefined } });
      toast.success(`আপনাকে টেস্ট পাঠানো হয়েছে: ${out.channels.map((c) => (c === "email" ? "ইমেইল" : "push")).join(", ")}`);
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  return (
    <Card className="border-2 border-[#C9A227]/40">
      <SectionTitle>{f.id ? "✏️ নিয়ম এডিট" : "➕ নতুন নিয়ম"} · {PRAYER_BN[f.prayer]}</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="ওয়াক্ত"><select className={inputCls} value={f.prayer} onChange={(e) => set({ prayer: e.target.value })}>{RULE_PRAYERS.map((p) => <option key={p} value={p}>{PRAYER_BN[p]}</option>)}</select></Field>
        <Field label="ধরন">
          <select className={inputCls} value={f.rule_type} onChange={(e) => set({ rule_type: e.target.value })}>
            <option value="waqt">ওয়াক্ত (ওয়াক্ত শুরুর সময় থেকে)</option>
            <option value="jamaat">জামাত (মসজিদের জামাতের সময় থেকে)</option>
          </select>
        </Field>
        <Field label="মাধ্যম">
          <div className="flex gap-4 pt-2 text-sm">
            {[["push", "Push"], ["email", "ইমেইল"]].map(([c, label]) => (
              <label key={c} className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={f.channels.includes(c)} onChange={() => toggleChannel(c)} />{label}</label>
            ))}
          </div>
        </Field>
        <Field label="শুরু (মিনিট)" hint="আগে হলে মাইনাস: −১০ = ১০ মিনিট আগে, ০ = ঠিক সময়ে, ৫ = ৫ মিনিট পরে">
          <input type="number" min="-240" max="240" className={inputCls} value={f.offset_minutes} onChange={(e) => set({ offset_minutes: e.target.value })} />
        </Field>
        <Field label="কতবার যাবে"><input type="number" min="1" max="30" className={inputCls} value={f.repeat_count} onChange={(e) => set({ repeat_count: e.target.value })} /></Field>
        <Field label="কত মিনিট পরপর"><input type="number" min="1" max="180" className={inputCls} disabled={Number(f.repeat_count) <= 1} value={f.repeat_interval_minutes} onChange={(e) => set({ repeat_interval_minutes: e.target.value })} /></Field>
      </div>
      <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
        ⏱ {timingText(f)}।{sendTimes.length > 0 && f.rule_type === "waqt" && <> আজ (ঢাকা) পাঠানোর সময়: {sendTimes.join(", ")}। প্রতিদিনের আসল ওয়াক্ত থেকে হিসাব হবে, তাই সময় নিজে থেকে বদলাবে।</>}
        {f.rule_type === "jamaat" && <> প্রত্যেক ব্যবহারকারীর মসজিদের (না থাকলে ডিফল্ট মসজিদের) সেই দিনের জামাতের সময় ধরে হিসাব হবে। যারা জামাত রিমাইন্ডার বন্ধ রেখেছেন তারা পাবেন না।</>}
        {f.prayer === "jumuah" && <> জুমার নিয়ম শুধু শুক্রবারে চলবে; সেদিন একই ধরনের যোহরের নিয়ম চলবে না।</>}
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="শিরোনাম"><input className={inputCls} maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="ইমেইলের বিষয় (subject)" hint="খালি রাখলে শিরোনামই বিষয় হবে"><input className={inputCls} maxLength={160} value={f.email_subject || ""} onChange={(e) => set({ email_subject: e.target.value })} /></Field>
        <Field label="মূল লেখা"><textarea rows={3} className={inputCls} maxLength={1000} value={f.body} onChange={(e) => set({ body: e.target.value })} /></Field>
        <Field label="নসিহত (ঐচ্ছিক, ইমেইলে আলাদা বক্সে)"><textarea rows={3} className={inputCls} maxLength={2000} value={f.nasihat || ""} onChange={(e) => set({ nasihat: e.target.value })} /></Field>
      </div>
      <p className="mt-1 text-xs text-gray-500">{VARS_HELP}</p>

      <div className="mt-4">
        <p className="mb-2 text-sm font-medium">বাটন (সর্বোচ্চ ২টি)</p>
        {f.buttons.map((b, i) => (
          <div key={i} className="mb-2 grid gap-2 rounded-xl border border-gray-100 p-2 sm:grid-cols-[1fr_1fr_1fr_auto] dark:border-slate-700">
            <input className={inputCls} placeholder="বাটনের লেখা" maxLength={40} value={b.label} onChange={(e) => setBtn(i, { label: e.target.value })} />
            <select className={inputCls} value={b.action} onChange={(e) => setBtn(i, { action: e.target.value })}>{Object.entries(ACTION_BN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            {b.action === "link" ? <input className={inputCls} placeholder="/namaz/tracker বা https://…" value={b.url || ""} onChange={(e) => setBtn(i, { url: e.target.value })} />
              : b.action === "snooze" ? <input type="number" min="1" max="120" className={inputCls} title="কত মিনিট পরে" value={b.snooze_minutes ?? DEFAULT_SNOOZE_MINUTES} onChange={(e) => setBtn(i, { snooze_minutes: Number(e.target.value) })} />
              : <span className="self-center text-xs text-gray-500">চাপলে প্রোফাইলের ট্র্যাকারে নামাজ পড়া হিসেবে যোগ হবে, এই ওয়াক্তের বাকি রিমাইন্ডার বন্ধ হবে।</span>}
            <Button variant="ghost" className="text-red-600" onClick={() => set({ buttons: f.buttons.filter((_, j) => j !== i) })}>✕</Button>
          </div>
        ))}
        {f.buttons.length < 2 && <Button variant="outline" className="!min-h-0 !py-1 text-sm" onClick={() => set({ buttons: [...f.buttons, { label: "", action: "link", url: "/namaz" }] })}>+ বাটন</Button>}
        <p className="mt-1 text-xs text-gray-500">Push-এ আজান থাকলে প্রথম বাটন হবে “🔊 আজান শুনুন” (ব্রাউজার সর্বোচ্চ ২টি বাটন দেখায়)। ইমেইলে সব বাটন দেখাবে।</p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="আজানের অডিও"><AdhanAudioPicker value={f.adhan_audio_url || ""} onChange={(v) => set({ adhan_audio_url: v })} defaultUrl={defaultAdhan} /></Field>
        <Field label="আজান কখন বাজবে"><select className={inputCls} value={f.adhan_play} onChange={(e) => set({ adhan_play: e.target.value })}>{ADHAN_PLAY.map((k) => <option key={k} value={k}>{PLAY_BN[k]}</option>)}</select></Field>
      </div>
      <Toggle label="নিয়ম চালু" checked={f.is_active !== false} onChange={(v) => set({ is_active: v })} />

      <div className="mt-4"><p className="mb-2 text-sm font-medium">👁 প্রিভিউ</p><RulePreview rule={f} sampleTime={sampleBase} /></div>
      {errs.length > 0 && <div className="mt-3"><Notice tone="red">{errs.join(" · ")}</Notice></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy}>{busy ? "…" : "সংরক্ষণ"}</Button>
        <Button variant="outline" onClick={test} disabled={busy}>🧪 আমাকে টেস্ট পাঠাও</Button>
        <Button variant="ghost" onClick={onCancel}>বাতিল</Button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- rules page
export function NotifyRulesAdmin() {
  const { supabase, isSuperAdmin } = useNamaz();
  const [settings, setSettings] = useState({});
  const [rules, setRules] = useState([]);
  const [tab, setTab] = useState("fajr");
  const [editing, setEditing] = useState(null);
  const [statsKey, setStatsKey] = useState(0);
  const loadSettings = useCallback(async () => {
    const { data } = await supabase.from("platform_settings").select("*");
    setSettings(Object.fromEntries((data || []).map((r) => [r.key, r.value])));
  }, [supabase]);
  const saveSetting = async (key, value, isPublic) => {
    const { error } = await supabase.from("platform_settings").upsert({ key, value, is_public: isPublic }, { onConflict: "key" });
    if (error) return toast.error(error.message);
    toast.success("সংরক্ষণ হয়েছে"); loadSettings(); setStatsKey((k) => k + 1);
  };
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("notification_rules").select("*").order("prayer").order("sort_order").order("created_at");
    if (error) toast.error(error.message); else setRules(data || []);
  }, [supabase]);
  useEffect(() => { load(); loadSettings(); }, [load, loadSettings]);
  const loc = settings.default_location || { latitude: 23.8103, longitude: 90.4125, timezone: TZ };
  const todayTimes = useMemo(() => {
    try {
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
      return computeDay({ latitude: loc.latitude, longitude: loc.longitude, date, timeZone: TZ, settings: settings.default_calculation || {}, overrides: [] });
    } catch { return null; }
  }, [loc.latitude, loc.longitude, settings.default_calculation]);

  if (!isSuperAdmin) return <Notice tone="blue">এই পেজ শুধু সুপার অ্যাডমিনের জন্য।</Notice>;
  const activeCount = rules.filter((r) => r.is_active).length;
  const list = rules.filter((r) => r.prayer === tab);
  const toggle = async (r, v) => { const { error } = await supabase.from("notification_rules").update({ is_active: v }).eq("id", r.id); if (error) toast.error(error.message); else load(); };
  const remove = async (r) => {
    if (!window.confirm(`"${r.title}" নিয়মটি মুছে ফেলবেন? এর অপেক্ষমাণ মেসেজও বাতিল হবে।`)) return;
    const { error } = await supabase.from("notification_rules").delete().eq("id", r.id);
    if (error) toast.error(error.message); else { toast.success("মুছে ফেলা হয়েছে"); load(); }
  };
  const sendNow = async (r) => {
    if (!window.confirm(`"${r.title}" এখনই সব ব্যবহারকারীকে (${r.channels.map((c) => (c === "email" ? "ইমেইল" : "push")).join(" + ")}) পাঠাবেন?`)) return;
    try { const out = await callAdmin(supabase, { action: "send_rule_now", rule_id: r.id }); toast.success(`${bn(out.queued)}টি মেসেজ পাঠানোর জন্য রাখা হয়েছে; এক মিনিটের মধ্যে যাবে।`); }
    catch (e) { toast.error(e.message); }
  };
  const testSaved = async (r) => {
    try { const out = await callAdmin(supabase, { action: "test_rule", rule: r }); toast.success(`আপনাকে টেস্ট পাঠানো হয়েছে: ${out.channels.join(", ")}`); }
    catch (e) { toast.error(e.message); }
  };
  const replan = async () => {
    try { const out = await callAdmin(supabase, { action: "replan" }); toast.success(`পরিকল্পনা হালনাগাদ: নতুন ${bn(out.inserted || 0)}টি মেসেজ`); }
    catch (e) { toast.error(e.message); }
  };

  return (
    <>
      <Card>
        <SectionTitle right={<Button variant="outline" onClick={replan}>🔄 এখনই পরিকল্পনা হালনাগাদ</Button>}>🔔 নোটিফিকেশন ও ইমেইল</SectionTitle>
        <Notice tone={activeCount ? "green" : "gold"}>
          {activeCount
            ? `${bn(activeCount)}টি নিয়ম চালু। এখন ব্যবহারকারীর নিজের রিমাইন্ডার সময়ের বদলে এই নিয়মগুলো অনুযায়ী মেসেজ যাবে (সেহরি/ইফতার আগের মতো)।`
            : "কোনো নিয়ম চালু নেই, তাই আগের স্বয়ংক্রিয় রিমাইন্ডার চলছে। একটি নিয়ম চালু করলেই এই নিয়মগুলো সেই জায়গা নেবে।"}
        </Notice>
        <p className="mt-2 text-xs text-gray-500">ইঞ্জিন প্রতি মিনিটে বকেয়া মেসেজ পাঠায়; একই মেসেজ দুবার যায় না, ব্যর্থ হলে আবার চেষ্টা করে। কেউ “পড়েছি” চাপলে সেই ওয়াক্তের বাকি রিমাইন্ডার বন্ধ হয়। নিয়ম এডিট বা মুছলে অপেক্ষমাণ মেসেজও বদলে যায়। ব্যবহারকারী নোটিফিকেশন পেজ বা ইমেইলের নিচের লিংক থেকে ইমেইল বন্ধ করতে পারেন।</p>
        <div className="mt-3 flex flex-wrap gap-1">
          {RULE_PRAYERS.map((p) => {
            const n = rules.filter((r) => r.prayer === p);
            return (
              <button key={p} type="button" onClick={() => { setTab(p); setEditing(null); }}
                className={`rounded-lg px-3 py-1.5 text-sm ${tab === p ? "bg-[#C9A227] text-white" : "bg-gray-50 hover:bg-gray-100 dark:bg-slate-800"}`}>
                {PRAYER_BN[p]} <span className="opacity-75">({bn(n.filter((r) => r.is_active).length)}/{bn(n.length)})</span>
              </button>
            );
          })}
        </div>
      </Card>

      {editing ? (
        <RuleEditor key={editing.id || "new"} initial={editing} defaultAdhan={settings.adhan?.audio_url || "/namaz-adhan.mp3"} todayTimes={todayTimes}
          onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      ) : (
        <Card>
          <SectionTitle right={<Button onClick={() => setEditing(blankRule(tab))}>+ {PRAYER_BN[tab]}-এর নতুন নিয়ম</Button>}>{PRAYER_BN[tab]}-এর নিয়ম</SectionTitle>
          {!list.length && <p className="text-sm text-gray-500">এখনো কোনো নিয়ম নেই।</p>}
          <ul className="divide-y divide-gray-100 dark:divide-slate-700">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.title} {!r.is_active && <span className="ms-1 rounded bg-gray-100 px-1.5 text-xs text-gray-500 dark:bg-slate-800">বন্ধ</span>}</p>
                  <p className="text-xs text-gray-500">
                    {r.rule_type === "jamaat" ? "জামাত" : "ওয়াক্ত"} · {r.channels.map((c) => (c === "email" ? "ইমেইল" : "Push")).join(" + ")} · {timingText(r)}
                    {r.adhan_play !== "none" && ` · 🔊 আজান: ${PLAY_BN[r.adhan_play]}`}
                  </p>
                </div>
                <input type="checkbox" className="toggle toggle-primary toggle-sm" checked={r.is_active} onChange={(e) => toggle(r, e.target.checked)} aria-label="চালু/বন্ধ" />
                <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => setEditing({ ...r, nasihat: r.nasihat || "", email_subject: r.email_subject || "", adhan_audio_url: r.adhan_audio_url || "" })}>এডিট</Button>
                <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => testSaved(r)}>🧪 টেস্ট</Button>
                <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => sendNow(r)}>📤 এখনই পাঠান</Button>
                <Button variant="ghost" className="!min-h-0 !py-1 text-xs text-red-600" onClick={() => remove(r)}>ডিলিট</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <EmailStats settings={settings} saveSetting={saveSetting} reloadKey={statsKey} />
      <DeliveryLog />
    </>
  );
}

// ---------------------------------------------------------------- delivery log (sent / failed)
function DeliveryLog() {
  const { supabase } = useNamaz();
  const [channel, setChannel] = useState("email");
  const [status, setStatus] = useState("all");
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    let q = supabase.from("notification_logs").select("*").order("created_at", { ascending: false }).limit(100);
    if (channel !== "all") q = q.eq("channel", channel);
    if (status !== "all") q = q.eq("status", status);
    const { data, error } = await q;
    if (error) toast.error(error.message); else setRows(data || []);
  }, [supabase, channel, status]);
  useEffect(() => { load(); }, [load]);
  const STATUS_BN = { sent: "পাঠানো", failed: "ব্যর্থ", skipped: "বাদ" };
  return (
    <Card>
      <SectionTitle right={
        <div className="flex gap-2">
          <select className="select select-bordered select-sm dark:bg-slate-900" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="email">ইমেইল</option><option value="push">Push</option><option value="in_app">অ্যাপের ভেতরে</option><option value="all">সব মাধ্যম</option>
          </select>
          <select className="select select-bordered select-sm dark:bg-slate-900" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">সব</option><option value="sent">পাঠানো</option><option value="failed">ব্যর্থ</option><option value="skipped">বাদ</option>
          </select>
          <Button variant="outline" className="!min-h-0 !py-1" onClick={load}>↻</Button>
        </div>
      }>📜 পাঠানো / ব্যর্থ লগ</SectionTitle>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-xs">
          <thead><tr className="text-gray-500"><th className="p-2 text-start">সময় (ঢাকা)</th><th className="p-2 text-start">মাধ্যম</th><th className="p-2 text-start">অবস্থা</th><th className="p-2 text-start">বিস্তারিত</th></tr></thead>
          <tbody>{rows.map((l) => (
            <tr key={l.id} className="border-t border-gray-100 dark:border-slate-700">
              <td className="p-2 whitespace-nowrap">{dhakaTime(l.created_at)}</td>
              <td className="p-2">{l.channel === "email" ? "ইমেইল" : l.channel === "push" ? "Push" : "অ্যাপ"}</td>
              <td className={`p-2 ${l.status === "sent" ? "text-green-600" : l.status === "failed" ? "text-red-600" : "text-gray-500"}`}>{STATUS_BN[l.status] || l.status}</td>
              <td className="max-w-[320px] truncate p-2" title={l.error || l.provider_message_id || ""}>{l.error || l.provider_message_id || ""}</td>
            </tr>))}
          </tbody>
        </table>
        {!rows.length && <p className="p-2 text-sm text-gray-500">কোনো লগ নেই।</p>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- announcements
const CH_BN = { push: "Push", email: "ইমেইল", in_app: "অ্যাপের ভেতরে" };
const blankAnn = () => ({ id: null, title_bn: "", body_bn: "", link: "", starts_at: "", ends_at: "", channels: ["in_app", "push", "email"], is_published: true, notify_users: true });
const annState = (a) => (a.cancelled_at ? ["বাতিল", "text-gray-500"] : a.notified_at ? ["পাঠানো হয়েছে", "text-green-600"]
  : !a.is_published ? ["খসড়া", "text-gray-500"] : new Date(a.starts_at) > new Date() ? ["নির্ধারিত", "text-[#C9A227]"] : a.notify_users ? ["এখনই যাবে", "text-blue-600"] : ["প্রকাশিত", "text-green-600"]);

export function AnnouncementsAdmin() {
  const { supabase, user, isSuperAdmin } = useNamaz();
  const [rows, setRows] = useState([]);
  const [f, setF] = useState(blankAnn());
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("announcements").select("*").order("starts_at", { ascending: false }).limit(100);
    if (error) toast.error(error.message); else setRows(data || []);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);
  if (!isSuperAdmin) return <Notice tone="blue">এই পেজ শুধু সুপার অ্যাডমিনের জন্য।</Notice>;
  const toggleCh = (c) => setF((x) => ({ ...x, channels: x.channels.includes(c) ? x.channels.filter((y) => y !== c) : [...x.channels, c] }));

  const submit = async (e) => {
    e.preventDefault();
    if (!f.channels.length) return toast.error("অন্তত একটি মাধ্যম বাছাই করুন");
    setBusy(true);
    const row = {
      title_bn: f.title_bn.trim(), body_bn: f.body_bn.trim(), link: f.link.trim() || null, channels: f.channels,
      starts_at: fromDhakaInput(f.starts_at) || new Date().toISOString(), ends_at: fromDhakaInput(f.ends_at),
      is_published: f.is_published, notify_users: f.notify_users,
    };
    const { error } = f.id ? await supabase.from("announcements").update(row).eq("id", f.id) : await supabase.from("announcements").insert({ ...row, created_by: user?.id });
    setBusy(false);
    if (error) return toast.error(error.message);
    const later = new Date(row.starts_at) > new Date();
    toast.success(f.id ? "ঘোষণা আপডেট হয়েছে" : later ? `ঘোষণা নির্ধারিত: ${dhakaTime(row.starts_at)}` : row.notify_users && row.is_published ? "ঘোষণা এক মিনিটের মধ্যে পাঠানো হবে" : "ঘোষণা সংরক্ষণ হয়েছে");
    setF(blankAnn()); load();
  };
  const sendNow = async (a) => {
    if (!window.confirm(`"${a.title_bn}" এখনই ${(a.channels || []).map((c) => CH_BN[c]).join(" + ")}-এ পাঠাবেন?`)) return;
    try { const out = await callAdmin(supabase, { action: "send_announcement_now", id: a.id }); toast.success(`${bn(out.queued)}টি মেসেজ পাঠানোর জন্য রাখা হয়েছে`); load(); }
    catch (e) { toast.error(e.message); }
  };
  const cancel = async (a) => {
    if (!window.confirm(`"${a.title_bn}" বাতিল করবেন? অপেক্ষমাণ মেসেজও যাবে না।`)) return;
    try { await callAdmin(supabase, { action: "cancel_announcement", id: a.id }); toast.success("ঘোষণা বাতিল হয়েছে"); load(); }
    catch (e) { toast.error(e.message); }
  };
  const remove = async (a) => {
    if (!window.confirm("ঘোষণাটি পুরোপুরি মুছে ফেলবেন?")) return;
    const { error } = await supabase.from("announcements").delete().eq("id", a.id);
    if (error) toast.error(error.message); else load();
  };
  const edit = (a) => setF({ id: a.id, title_bn: a.title_bn, body_bn: a.body_bn, link: a.link || "", starts_at: toDhakaInput(a.starts_at), ends_at: toDhakaInput(a.ends_at), channels: a.channels || ["in_app", "push", "email"], is_published: a.is_published, notify_users: a.notify_users });

  return (
    <Card>
      <SectionTitle>📢 ঘোষণা</SectionTitle>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="শিরোনাম"><input required className={inputCls} maxLength={160} value={f.title_bn} onChange={(e) => setF({ ...f, title_bn: e.target.value })} /></Field>
        <Field label="লিংক (ঐচ্ছিক)"><input className={inputCls} placeholder="/namaz বা https://…" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="লেখা"><textarea required rows={4} className={inputCls} value={f.body_bn} onChange={(e) => setF({ ...f, body_bn: e.target.value })} /></Field></div>
        <Field label="পাঠানোর তারিখ-সময় (ঢাকা)" hint="খালি রাখলে এখনই"><input type="datetime-local" className={inputCls} value={f.starts_at} onChange={(e) => setF({ ...f, starts_at: e.target.value })} /></Field>
        <Field label="শেষ হবে (ঐচ্ছিক, ঢাকা)"><input type="datetime-local" className={inputCls} value={f.ends_at} onChange={(e) => setF({ ...f, ends_at: e.target.value })} /></Field>
        <Field label="মাধ্যম">
          <div className="flex flex-wrap gap-4 pt-2 text-sm">
            {Object.entries(CH_BN).map(([c, label]) => <label key={c} className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={f.channels.includes(c)} onChange={() => toggleCh(c)} />{label}</label>)}
          </div>
        </Field>
        <div className="space-y-1 pt-6 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={f.is_published} onChange={(e) => setF({ ...f, is_published: e.target.checked })} />প্রকাশ করুন (পোর্টালে দেখাবে)</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={f.notify_users} onChange={(e) => setF({ ...f, notify_users: e.target.checked })} />নির্ধারিত সময়ে ব্যবহারকারীদের পাঠান</label>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>{busy ? "…" : f.id ? "আপডেট করুন" : "সংরক্ষণ"}</Button>
          {f.id && <Button variant="ghost" onClick={() => setF(blankAnn())}>নতুন ঘোষণা</Button>}
        </div>
      </form>
      <p className="mt-2 text-xs text-gray-500">যারা ঘোষণা পেতে সম্মতি দিয়েছেন শুধু তারা পাবেন; ইমেইল বন্ধ রাখা ব্যবহারকারী ইমেইল পাবেন না।</p>
      <ul className="mt-4 divide-y divide-gray-100 text-sm dark:divide-slate-700">
        {rows.map((a) => {
          const [label, tone] = annState(a);
          const waiting = !a.notified_at && !a.cancelled_at;
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{a.title_bn} <span className={`ms-1 text-xs ${tone}`}>● {label}</span></p>
                <p className="text-xs text-gray-500">{dhakaTime(a.starts_at)} · {(a.channels || []).map((c) => CH_BN[c]).join(" + ")}{a.notified_at ? ` · পাঠানো ${dhakaTime(a.notified_at)}` : ""}</p>
              </div>
              {waiting && <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => edit(a)}>এডিট</Button>}
              <Button variant="outline" className="!min-h-0 !py-1 text-xs" onClick={() => sendNow(a)}>📤 এখনই পাঠান</Button>
              {waiting && <Button variant="ghost" className="!min-h-0 !py-1 text-xs text-amber-700" onClick={() => cancel(a)}>বাতিল</Button>}
              <Button variant="ghost" className="!min-h-0 !py-1 text-xs text-red-600" onClick={() => remove(a)}>✕</Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
